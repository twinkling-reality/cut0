// MCP over Streamable HTTP at POST /mcp. Revision 2026-07-28 first: every request carries its
// version, client and capabilities in _meta, mirrored in MCP-Protocol-Version, Mcp-Method and
// Mcp-Name headers; no session, no initialize. Clients of 2025-11-25 and earlier still work: they
// send initialize, and every later request of theirs is answered statelessly in their revision.
// JSON responses only. The caller's lane and scopes come from its bearer token (checked by the daemon).
import { SAID_SHAPE, STORIES_FIELD, STORIES_SHAPE } from './door-tools/stories.mjs';
import crypto from 'node:crypto';
import { KINDS, HOW, BASIS } from './posts.mjs';
import { Refusal } from './refusal.mjs';
import { diskFull, FULL_LINE } from './sqlite-safe.mjs';
import { VERSION } from './store.mjs';
import { LOOKUP_TOOL } from './frame-lookup.mjs';
import { PREVIEW_TOOL } from './previews.mjs';
import { LAY_SHOTS_TOOL } from './door-tools/lay-shots.mjs';
import { LOOK_TOOL } from './door-tools/look.mjs';
import { MOST_EDITS, MOST_RANGES } from './fcp/export.mjs';
import { MOST_MEDIA_ITEMS } from './limits.mjs';
import { MOST_ABOUT } from './question-fields.mjs';
import { LISTEN_TOOL } from './listen.mjs';
import { PIECES } from './footage/sentence.mjs';
import { DELIVER_TOOL } from './deliver.mjs';
import { MEASURES } from './learning.mjs';
import { WHYS } from './ingest/why.mjs';
import { ASK_LINE } from './ask-map.mjs';
import { shortTool, whatTools } from './tool-list.mjs';
import { FRAMES, FRAMES_TOOL, framesContent } from './frames.mjs';
import { SHOW_TOOL, OPEN_TOOL, UI, VIEW_MIME, VIEW_URI, showLines, showsViews } from './chat-view.mjs';

export const MODERN = '2026-07-28';
export const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
export const SUPPORTED = [MODERN, LEGACY[0]];
const SERVER_INFO = { name: 'cut0', version: VERSION };
// This server has a view for a chat to draw (MCP Apps, chat-view.mjs).
const EXTENSIONS = { [UI]: { mimeTypes: [VIEW_MIME] } };
// A client of an earlier revision says once, in initialize, that it shows views: its later requests
// carry it in the session id they were given. It names no session, and nothing is kept by it.
const VIEWS_SESSION = /^ui-[0-9a-f-]{36}$/;
const P = 'io.modelcontextprotocol/';

// What a chat gets of cut0 at its start, unasked. Claude Code reads the first 4,096 characters of it (2,048 before its
// version 2.1.296) and drops the rest, so what comes first is what every chat needs (code.claude.com/docs/en/mcp).
export const MOST_INSTRUCTIONS = 4096;
export const INSTRUCTIONS = [
  'First call lane_resume: who you are here, the project your token is for, and what the owner answered since; then read cut0://so-far/<project>, one page on where the film stands (unless it was given to you as you began), and brief for the scene you work on before you change anything.',
  'What they ask of the film, pass on with relay in their own words before you work on it, each wish by itself, also when there is no cut yet: what holds for all of it as a rule, the rest as a note, with the time where they name one. The next chat knows what was passed on, and no more.',
  'You propose and the owner decides: add versions, claims and questions with propose and board_post, and never edit the owner\'s files, Final Cut library or footage yourself.',
  'A tool answer that starts with Refused lists each field to fix: fix those and call again. A refusal about scope, a held file or a budget is the owner\'s or the lead\'s limit: do not work around it; say so to the owner.',
  'brief lists the owner\'s standing precedents, kept_shots (a clip and a range that stay whole), locked_parts (left as they stand in one version) and not_to_touch (a stretch of a cut that stays as it is): plan around them before you cut, and change one only when the owner asks. A no to one item is not a no to its kind.',
  'To show the person footage, call show_footage every time you would make a contact sheet, a grid of frames or a screenshot: clips play in the chat with their sound, or you get lines and one address to pass on.',
  'When what you made can be looked at, cut0 gives you one line with an address (for_person in the answer, or by itself as your turn ends): say it as the last line of your answer. Never ask them to go and look for it.',
  'Find footage with find: its project, and in phrasings one plain sentence with all you want of it ("quiet moments by the water with two people, not used yet"); the owner\'s rules come beside it (words for them: cut0://vocabulary). Nothing found is not "there is none": see looked and next. Read cut0:// addresses with read. Ranges are exact seconds on an asset\'s own timebase: cut0://range/<asset>/<in>-<out>.',
  'What you can ask, by what you want to do: cut0://ask, and all that one tool takes: cut0://ask/<tool>; {a*, b} is an object with a and b, and a is needed. Every shot by what is seen in it: cut0://footage/<project>?q=<words>&people=none|one|two|more&time_of_day=&place= (?view=laughs: lines that end in a laugh; ?view=angles: a shot of the film from another side). The best moments not used yet: cut0://moments/<project>?limit=10. A long answer is cut: <list>_left_out has how many more, and where. To check a version: cut0://problems/<project>/<version>.',
  'propose adds what you conclude, with a confidence and the ids of your evidence, and overwrites nothing. An open question of the owner\'s (open_asks) is answered by its id in answers_asks of a propose or a board_post. Hear the owner with board_inbox (pass its next cursor back) and cut0://notes/<project>; save where you are with lane_checkpoint.',
  'Also: frame_lookup (which clip a screenshot shows, and where), preview (a short clip, or two side by side, in a post), deliver (the film as one movie), export_fcpxml (for Final Cut Pro), listen (the sound of a public video page, in numbers), ingest (the lead reads in a folder), look_at_frames (frames for your own eyes, once the owner turns it on: else you get measurements and ids, never footage).',
  'How to work with cut0: read cut0://skill.',
].join(' ');
const STORY_TYPES = ['decision', 'precedent', 'branch', 'concept', 'step', 'guide'];
const declareProps = {
  scene: { type: 'string', description: 'the scene of the film this is about: its id ("sc12") or key ("opening-scene") from cut0://story/<project>; the owner\'s standing precedents for it, the scenes around it and the threads through it come back in standing' },
  topics: { type: 'array', items: { type: 'string' }, description: 'topic names from cut0://vocabulary, e.g. ["song", "pace"]: standing precedents that share one come back too' },
};

const madeSchema = {
  type: 'object', description: 'How this was made. how and basis always; rough, silent and unseen for preview and comparison.',
  properties: {
    how: { type: 'string', enum: HOW }, basis: { type: 'string', enum: BASIS }, rough: { type: 'boolean' }, silent: { type: 'boolean' },
    unseen: { type: 'string', description: 'what this does not show or let you hear' },
  },
  required: ['how', 'basis'],
  additionalProperties: false,
};
const subjectSchema = {
  description: 'What the claim is about: "project", "cut0://asset/<id>", "cut0://range/<asset>/<in>-<out>", {"asset", "in", "out"} in seconds (numbers, or exact like "1001/30000"), or a scene ("cut0://scene/<project>/<scene>" or {"scene": "<id or key>"}).',
  anyOf: [
    { type: 'string' },
    { type: 'object', properties: { asset: { type: 'string' }, in: { type: ['number', 'string'] }, out: { type: ['number', 'string'] } }, required: ['asset'], additionalProperties: false },
    { type: 'object', properties: { scene: { type: 'string' } }, required: ['scene'], additionalProperties: false },
  ],
};
const songProps = { asset: { type: 'string' }, song_in: { type: ['number', 'string'] }, film_in: { type: ['number', 'string'] } };
// What an answer plays, and what a question is about (question-media.mjs): a shot, never the whole
// project or a scene, which have no one range to play.
const shotSchema = { type: ['object', 'string'], description: '{asset, in, out} in seconds, or cut0://range/<asset>/<in>-<out>' };
const answerPlays = {
  media: { type: 'array', maxItems: MOST_MEDIA_ITEMS, items: shotSchema, description: 'the shots this answer plays' },
  song: {
    type: 'object', properties: { ...songProps, at: { type: ['number', 'string'], description: 'seconds into the pictures where the song starts' } }, required: ['asset'], additionalProperties: false,
    description: 'the song this answer plays, heard under the pictures the question is about',
  },
};
const aboutSchema = { type: 'array', maxItems: MOST_ABOUT, items: shotSchema, description: 'the shot, or the few, the question itself is about: he plays them with Space' };
const heldAboutSchema = { ...aboutSchema, type: ['array', 'null'] };
const heldOptionsSchema = {
  type: ['array', 'null'], minItems: 2, maxItems: 12,
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' }, label: { type: 'string', maxLength: 300 },
      note: { type: 'string', maxLength: 2000 }, recommended: { type: 'boolean' },
      branch: { type: 'string' }, ...answerPlays,
    },
    required: ['id', 'label'],
    additionalProperties: false,
  },
};

const methodRefSchema = { type: ['string', 'object'] };
const refLinkSchema = { type: ['string', 'object'] };
const songSchema = {
  type: 'object',
  properties: songProps,
  required: ['asset'],
  additionalProperties: false,
};
const appRefSchema = {
  type: 'object',
  properties: { name: { type: 'string' }, version: { type: 'string' } },
  required: ['name'],
  additionalProperties: false,
};
const referenceSchema = {
  type: 'object',
  properties: {
    level: { type: 'string', enum: ['person', 'identity', 'work'] }, project: { type: 'string' }, identity: { type: 'string' },
    asset: { type: 'string' }, url: { type: 'string' }, uses: { type: 'string' }, reason: { type: 'string' },
    in: { type: 'number', minimum: 0 }, out: { type: 'number', minimum: 0 }, ai_made: { type: 'boolean' },
    source: { type: 'string' }, retire: { type: 'string' },
  },
  additionalProperties: false,
};
const versionDateSchema = { type: ['string', 'null'], maxLength: 40, description: 'ISO date ("2026-03-16") or ISO-8601 timestamp when this version was cut' };
const versionVerdictSchema = {
  anyOf: [
    { type: 'string', minLength: 1, maxLength: 2000 },
    {
      type: 'object',
      properties: {
        status: { type: ['string', 'null'], enum: ['keep', 'pick', 'accept', 'reject', 'cut', 'revise', 'hold', 'maybe', null] },
        text: { type: ['string', 'null'], maxLength: 2000 },
        note: { type: ['string', 'null'], maxLength: 2000 },
      },
      additionalProperties: false,
    },
    { type: 'null' },
  ],
  description: 'verdict on this version (status and/or note); owner verdicts are verified and cannot be overwritten by lanes',
};
const versionExportSchema = {
  anyOf: [
    { type: 'string', minLength: 1, maxLength: 200 },
    {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'cut0 export id ("x12")' },
        asset: { type: 'string', description: 'ingested render asset id ("a...")' },
        name: { type: 'string', maxLength: 200, description: 'plain label for the export (never a file path or extension)' },
      },
      additionalProperties: false,
    },
    { type: 'null' },
  ],
  description: 'linked export record id ("x12"), ingested render asset id, or plain export label',
};
const priorRoutePieceSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' }, sequence: { type: ['string', 'null'] }, duration_s: { type: ['number', 'null'] },
    replaced_by: { type: ['string', 'null'] }, why: { type: ['string', 'null'] },
  },
  required: ['name'],
  additionalProperties: false,
};
const priorRouteSchema = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['add', 'update', 'end'] }, route: { type: 'string' }, name: { type: 'string' },
    sequence: { type: ['string', 'null'] }, duration_s: { type: ['number', 'null'] }, dropped_at: { type: 'string' },
    why: { type: 'string' }, pieces: { type: 'array', minItems: 1, maxItems: 100, items: priorRoutePieceSchema },
    class: { type: 'string', enum: ['D', 'P'] },
  },
  additionalProperties: false,
};

export const TOOLS = [
  {
    name: 'find', title: 'Find in the project memory',
    description: 'Search claims, observations (labels, speech, moments, held frames), owner words, board posts and story records (decisions, precedents, branches, concepts, steps, guides) by words, or list them by filters. '
      + 'With project and phrasings, items are the shots that fit best, one a clip, whatever footage type is named, and records the story records; with the type of a story record it is the other way round, and the shots stand in shots. A phrasing is a plain sentence: how many people, who, where, on which day and at what time, how loud, how calm or wild, in what light, how the camera moves, how near, whether somebody speaks, what is said, what is heard, what must not be there and whether the film has it are read out of it and must all be so, and what is left is looked for in what every shot is described as and recognised as. Quiet, loud, calm, wild, bright and dark are held against this footage. Every shot has its seconds and why; near are shots with only a part of it, and without says what each lacks. asked says how each piece was understood, what could not be looked for, and pieces: change them and send them back as pieces to ask again. Several phrasings are one thing said in several ways (what it is called, what one sees, what one hears; for a rule, words from cut0://vocabulary), and a shot needs only one of them. looked says how much of the footage was looked through and how much was not, and next what could still find it. '
      + 'With scene or topics, the owner\'s standing precedents for them come back in standing, found without searching. Returns ids, one line each, and cut0:// addresses for read. When it covers words the owner has not shared with you, line says they were not searched.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'words that must all appear; the last may be the start of a word' },
        phrasings: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string' }, description: 'one sentence with all you look for, or several ways of saying it, by its name and by what one sees and hears; of several, a shot or a record needs only one, and some of its words' },
        pieces: { type: 'object', description: 'with project: the question taken apart, in place of a sentence or beside one, by the names asked.pieces gives; each must be so', properties: Object.fromEntries(Object.entries(PIECES).map(([k, description]) => [k, { description }])) },
        project: { type: 'string' },
        ...declareProps,
        type: { type: 'string', enum: ['asset', 'claim', 'observation', 'post', 'owner_words', 'fact', 'range_fact', ...STORY_TYPES] },
        asset: { type: 'string', description: 'only records about this asset id' },
        in: { type: ['number', 'string'] }, out: { type: ['number', 'string'], description: 'with asset: only records overlapping in..out seconds' },
        name: { type: 'string', description: 'observations whose name starts with this, e.g. "speech" or "segment.moment"' },
        predicate: { type: 'string' },
        status: { type: 'string', description: 'claims: proposed, accepted, rejected, edited, picked; precedents: standing, open, superseded, reversed; decisions: open, relayed, picked, rejected, delegated, answered, withdrawn; range facts: measured, unverified, confirmed, rejected' },
        kind: { type: 'string', description: 'assets: video, image, audio; precedents: pick, rejection, rule, delegation, reversal, ask, correction, note, question; range facts: open-vocabulary kind' },
        label: { type: 'string', description: 'range facts: substring filter on open-vocabulary label' },
        source: { type: 'string', enum: ['measured', 'agent', 'owner'], description: 'range facts: source filter' },
        checked: { type: 'string', enum: ['measured', 'unverified', 'confirmed', 'rejected'], description: 'range facts: verification state filter' },
        author: { type: 'string' }, decision: { type: 'string' }, branch: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    _meta: { 'anthropic/alwaysLoad': true },
  },
  {
    name: 'read', title: 'Read a cut0 address',
    description: 'Read one cut0:// address. What each answers, by what you want to do, is at cut0://ask, and all that one tool takes at cut0://ask/<tool>. <p> is the project, <v> a version (branch id), <s> a scene or part. '
      + `To ${ASK_LINE}.`,
    inputSchema: { type: 'object', properties: { uri: { type: 'string' } }, required: ['uri'], additionalProperties: false },
    annotations: { readOnlyHint: true },
    _meta: { 'anthropic/alwaysLoad': true },
  },
  {
    name: 'read_many', title: 'Read up to 50 cut0 addresses in one call',
    description: 'Read up to 50 cut0:// addresses (assets, moments, ranges, shots, batches, records) in one call with bounded total response bytes. Enforces all bound-token scopes, holds, and share.speech/share.private gates per URI.',
    inputSchema: {
      type: 'object',
      properties: {
        uris: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' }, description: 'list of 1 to 50 cut0:// addresses to read' },
        max_bytes: { type: 'integer', minimum: 1024, maximum: 1048576, description: 'maximum serialized UTF-8 response bytes before truncating remaining URIs (default 30000, what every chat takes whole)' },
      },
      required: ['uris'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'propose_many', title: 'Propose up to 50 clip claims or labels atomically',
    description: 'Submit up to 50 clip proposals, labels (range_facts), moment claims, or proposal bundles in one atomic transactional commit. Enforces all bound-token scopes, write-scope locks, holds, and share gates; any invalid item rolls back the whole batch.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'project id' },
        model: { type: 'string', description: 'model name' },
        ...declareProps,
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          description: 'list of 1 to 50 claims ({subject|asset, predicate, value, ...}), clip labels/range facts ({asset|range, from_s, to_s, kind?, label, ...}), or proposal bundles ({claims?, range_facts?, branches?, ...})',
          items: {
            type: 'object',
            properties: {
              subject: subjectSchema,
              asset: { type: 'string' },
              range: { type: ['string', 'object'] },
              in: { type: ['number', 'string'] },
              out: { type: ['number', 'string'] },
              from_s: { type: ['number', 'string'] },
              to_s: { type: ['number', 'string'] },
              predicate: { type: 'string' },
              kind: { type: 'string' },
              label: { type: 'string' },
              value: {},
              confidence: { type: 'number', minimum: 0, maximum: 1 },
              basis: { type: 'string', enum: ['measured', 'judged'] },
              how: { type: 'string' },
              note: { type: 'string' },
              evidence: { type: 'array', items: { type: 'string' } },
              supersedes: { type: 'string' },
              class: { type: 'string', enum: ['D', 'P'] },
              scene: { type: 'string' },
              topics: { type: 'array', items: { type: 'string' } },
              claims: { type: 'array', maxItems: 50, items: { type: 'object' } },
              range_facts: { type: 'array', maxItems: 50, items: { type: 'object' } },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['project', 'items'],
      additionalProperties: false,
    },
  },
  LOOKUP_TOOL,
  {
    name: 'propose', title: 'Propose claims and story records',
    description: 'Add claims to a project: what you conclude about the project, an asset or a range. Each claim: subject, predicate (dotted lowercase, e.g. "pick", "story.role", "shot.type"), value, confidence 0 to 1, '
      + 'basis ("measured" from observations or "judged"), how (short text), evidence (ids it rests on), and supersedes (your own earlier claim with no verdict yet). '
      + 'Ranges snap to the asset\'s own frames. Up to 500 claims a call. Claims land as proposals; the owner\'s verdicts set their status. '
      + 'Story records go in lists beside claims, all landing together or not at all: decisions {choice, scene, topics, question, about, options: [{id, label, media, song: {asset, song_in, film_in, at}, recommended}], context}; '
      + 'a question about a shot or a song names it, so that the owner sees and hears it with Space: about: [{asset, in, out}] is the shot, an option\'s song plays under it (or under the version) from second at, an option\'s media plays as it is; a held version takes the same in held_about and held_options; '
      + 'branches {scene, label, parent, direction (1 to 8 words), rationale, why, state (done | building | not built | superseded), built_s, row, held, planned_s, ranges [{asset or file, in, out}] or version_file, song, option: {decision, option}}; '
      + 'version_states {branch, state?, built_s?, row?, held?, why?, class?} (live progress update on a branch your lane authored; never overwrites owner version_state; why gives the reason of a version saved without one); concepts {id, prefLabel, altLabel, definition, broader, related}; '
      + 'links {from: a range, asset or record address, to: a concept id, relation: example | uses | broader | narrower | related}; steps {do, why, check, technique, film_range: {in, out}, decision, branch, evidence}; '
      + 'guides {title, goal, why, subgoals: [{label, steps: [{do, why, check}]}]}; actions {run, seq, time, source, tool, summary, result}; '
      + 'setups {range, promise, arc} (what a moment sets up, open until paid); payoffs {range, setup, text} (in a work of the same identity); '
      + 'facts {platform, text, source: {url, title}, as_of, measure, min, max, supersedes} (platform facts, not taste); lifts {precedent, level, works, precedents, why} (ask the owner to lift a precedent to outlet, identity or person level, citing the works where the call recurred); '
      + 'check_proposals {measure, its numbers and words, quote, said, acts, precedent, why} (suggest a check to the owner: it rests on his own words, quote, and where he said them, said; or on what he did, acts: at least three ids from cut0://acts/<project> that point the same way; or on both; a shot length outside the shots it cites needs a why that says where the number comes from; it changes nothing until he accepts it, and one he declined is not offered again, from the same words or the same acts); '
      + 'conflicts {between, why} (rules that clash, for the owner); references {level: "work", asset | url, reason, in, out, ai_made, source}; '
      + 'scenes {action, ..., reason} (a change to the film\'s scenes, as cut0://story shows them: split {scene, at_s, names}, divide {scene, at_s: [...], names}, merge {scenes, name}, boundary {scenes: [a, b], at_s}, '
      + 'order {scene, children}, nest {scenes, name}, unnest {scene}, add {name, parent, after, line}, rename {scene, name}, role {scene, role}, line {scene, line}, remove {scene}; it changes nothing until the owner accepts it). '
      + 'threads {action, ...} (what runs across scenes, as you name it: add {name, purpose, kind: song | clip sound | voice | look, spans: [{scene, line}]}; rename, purpose, kind, span, unspan {scenes} and end {thread} change a thread your lane made). '
      + 'prior_routes {action: add | update | end, ...} (an earlier whole film kept as a route: add {name, sequence?, duration_s?, dropped_at?, why, pieces: [{name, sequence?, duration_s?, replaced_by?, why?}], class?}; update/end {route} change a route your lane made). '
      + 'withdraw {question, why} (takes back a question of your own, "d12" or "p7" on the board, that the owner has not answered and nobody needs to answer any more: it stops waiting for him, and asking it again brings it back). '
      + 'Only the owner records precedents, lifts them and overrides rules.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string' },
        model: { type: 'string', description: 'the model you run on, as you know it' },
        premise: { type: ['string', 'object'], description: 'optional one-sentence film premise (string or {text, class})' },
        story_plan: {
          type: 'object',
          description: 'optional story and songs plan: premise, ordered planned parts, and chosen songs linked to cut0 song maps',
          properties: {
            premise: { type: 'string', maxLength: 600 },
            parts: {
              type: 'array',
              maxItems: 40,
              items: {
                type: 'object',
                properties: {
                  order: { type: 'integer', minimum: 1, maximum: 100 },
                  name: { type: 'string', maxLength: 120 },
                  role: { type: 'string', maxLength: 240 },
                  feel: { type: 'string', maxLength: 160 },
                },
                required: ['name'],
                additionalProperties: false,
              },
            },
            songs: {
              type: 'array',
              maxItems: 24,
              items: {
                type: 'object',
                properties: {
                  asset: { type: 'string' },
                  title: { type: 'string', maxLength: 160 },
                  part: { type: 'string', maxLength: 120 },
                  role: { type: 'string', maxLength: 200 },
                  feel: { type: 'string', maxLength: 160 },
                },
                additionalProperties: false,
              },
            },
            class: { type: 'string', enum: ['D', 'P'] },
          },
          required: ['premise'],
          additionalProperties: false,
        },
        stories: { ...STORIES_SHAPE, description: STORIES_FIELD },
        answers_asks: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' }, description: 'owner ask ids ("k12") this proposal answers' },
        ...declareProps,
        decisions: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              choice: { type: 'string' }, question: { type: 'string' }, scene: { type: 'string' }, planned_after: { type: ['string', 'null'] },
              topics: { type: 'array', items: { type: 'string' } }, context: { type: 'string' }, about: aboutSchema,
              options: {
                type: 'array', minItems: 2, maxItems: 12,
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' }, label: { type: 'string' }, recommended: { type: 'boolean' },
                    ...answerPlays, branch: { type: 'string' }, version: { type: 'string' }, note: { type: 'string' },
                  },
                  required: ['id', 'label'],
                  additionalProperties: false,
                },
              },
              post: { type: 'string' }, branch: { type: ['string', 'null'] }, source: { type: 'object' }, class: { type: 'string', enum: ['D', 'P'] },
            },
            required: ['choice', 'question', 'options'],
            additionalProperties: false,
          },
        },
        branches: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              scene: { type: 'string' }, planned_after: { type: ['string', 'null'] }, label: { type: 'string' }, direction: { type: 'string' }, why: { type: 'string' },
              rationale: { type: 'string' }, state: { type: 'string', enum: ['done', 'building', 'not built', 'superseded'] },
              built_s: { type: 'number', minimum: 0 }, row: { type: ['string', 'integer'] }, held: { type: ['string', 'null'] }, held_options: heldOptionsSchema, held_about: heldAboutSchema,
              date: versionDateSchema, verdict: versionVerdictSchema, export: versionExportSchema,
              planned_s: { type: 'number', minimum: 0 }, duration_s: { type: 'number', minimum: 0 }, parent: { type: ['string', 'null'] },
              version_file: { type: 'string', description: 'in place of ranges: a version file you saved in a folder cut0 follows, by its name or its path inside the folder' },
              ranges: {
                type: 'array', maxItems: MOST_MEDIA_ITEMS,
                items: {
                  anyOf: [
                    { type: 'string' },
                    {
                      type: 'object',
                      properties: {
                        asset: { type: 'string' }, file: { type: 'string', description: 'in place of asset: the clip\'s whole file name' }, in: { type: ['number', 'string'] }, out: { type: ['number', 'string'] }, note: { type: 'string' },
                        role: { type: 'string' }, reference: refLinkSchema,
                        answers_notes: { type: 'array', items: { type: 'string' } },
                        concepts: { type: 'array', items: methodRefSchema },
                      },
                      additionalProperties: false,
                    },
                  ],
                },
              },
              methods: { type: 'array', maxItems: 30, items: methodRefSchema },
              concepts: { type: 'array', maxItems: 30, items: methodRefSchema },
              answers_notes: { type: 'array', maxItems: 100, items: { type: 'string' } },
              reference: refLinkSchema,
              song: songSchema,
              option: { type: 'object', properties: { decision: { type: 'string' }, option: { type: 'string' } }, required: ['decision', 'option'], additionalProperties: false },
              post: { type: 'string' }, source: { type: 'object' }, class: { type: 'string', enum: ['D', 'P'] },
            },
            required: ['scene', 'label'],
            additionalProperties: false,
          },
        },
        version_states: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              branch: { type: 'string' }, why: { type: 'string', maxLength: 8000, description: 'why this version is there, when it was saved without a reason' },
              state: { type: ['string', 'null'], enum: ['done', 'building', 'not built', 'superseded', null] },
              built_s: { type: ['number', 'null'], minimum: 0 }, row: { type: ['string', 'integer', 'null'] },
              held: { type: ['string', 'null'] }, held_options: heldOptionsSchema, held_about: heldAboutSchema,
              date: versionDateSchema, verdict: versionVerdictSchema, export: versionExportSchema,
              class: { type: 'string', enum: ['D', 'P'] },
            },
            required: ['branch'],
            additionalProperties: false,
          },
        },
        concepts: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' }, prefLabel: { type: 'string' }, altLabel: { type: 'array', items: { type: 'string' } },
              definition: { type: 'string' }, scopeNote: { type: 'string' },
              broader: { type: 'array', items: { type: 'string' } }, related: { type: 'array', items: { type: 'string' } },
              app_steps: {
                type: 'array', maxItems: 5,
                items: {
                  type: 'object',
                  properties: { app: { type: 'string' }, version: { type: 'string' }, steps: { type: 'array', items: { type: 'string' } } },
                  required: ['app'],
                  additionalProperties: false,
                },
              },
              sources: { type: 'array', items: { type: 'string' } },
              feels_like: {
                type: 'array', maxItems: 12,
                items: {
                  anyOf: [
                    { type: 'string' },
                    {
                      type: 'object',
                      properties: { word: { type: 'string' }, status: { type: 'string', enum: ['confirmed', 'hypothesis'] } },
                      required: ['word'],
                      additionalProperties: false,
                    },
                  ],
                },
              },
              measurable: { type: 'string', enum: ['now', 'model', 'human'] },
            },
            required: ['id', 'prefLabel', 'definition'],
            additionalProperties: false,
          },
        },
        links: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              from: subjectSchema, to: { type: 'string' },
              relation: { type: 'string', enum: ['example', 'broader', 'narrower', 'related', 'uses'] },
              note: { type: 'string' }, confidence: { type: 'number', minimum: 0, maximum: 1 },
              class: { type: 'string', enum: ['D', 'P'] }, retracts: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
        steps: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              do: { type: 'string' }, why: { type: 'string' }, check: { type: 'string' },
              panel: { type: 'string' }, control: { type: 'string' }, value: { type: 'string' }, at: { type: 'string' },
              who: { type: 'string', enum: ['owner', 'agent', 'together'] }, technique: { type: 'string' },
              evidence: { type: 'array', items: { type: 'string' } },
              result: { type: 'string', enum: ['ok', 'error', 'unverified', 'landed'] },
              decision: { type: 'string' }, branch: { type: 'string' },
              film_range: {
                type: ['object', 'null'],
                properties: { in: { type: ['number', 'string'] }, out: { type: ['number', 'string'] } },
                required: ['in', 'out'],
                additionalProperties: false,
              },
              app: appRefSchema, class: { type: 'string', enum: ['D', 'P'] },
            },
            required: ['do', 'why', 'check'],
            additionalProperties: false,
          },
        },
        guides: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' }, goal: { type: 'string' }, why: { type: 'string' },
              subgoals: {
                type: 'array', minItems: 1, maxItems: 30,
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' }, label: { type: 'string' }, predict: { type: 'string' }, why: { type: 'string' },
                    why_source: { type: 'array', items: { type: 'string' } },
                    steps: {
                      type: 'array', minItems: 1, maxItems: 60,
                      items: {
                        type: 'object',
                        properties: {
                          n: { type: 'integer', minimum: 1 }, do: { type: 'string' }, why: { type: 'string' }, check: { type: 'string' },
                          panel: { type: 'string' }, control: { type: 'string' }, value: { type: 'string' }, at: { type: 'string' },
                          who: { type: 'string', enum: ['owner', 'agent', 'together'] }, technique: { type: 'string' },
                          evidence: { type: 'array', items: { type: 'string' } },
                        },
                        required: ['do', 'why', 'check'],
                        additionalProperties: false,
                      },
                    },
                  },
                  required: ['label', 'steps'],
                  additionalProperties: false,
                },
              },
              supersedes: { type: 'string' }, app: appRefSchema,
              pitfalls: {
                type: 'array', maxItems: 20,
                items: {
                  type: 'object',
                  properties: { text: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } } },
                  required: ['text'],
                  additionalProperties: false,
                },
              },
              source_runs: {
                type: 'array', maxItems: 20,
                items: {
                  type: 'object',
                  properties: { run: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } },
                  required: ['run'],
                  additionalProperties: false,
                },
              },
              outcome: {
                type: 'object',
                properties: { status: { type: 'string' }, measured: { type: 'string' }, open: { type: 'string' } },
                additionalProperties: false,
              },
              class: { type: 'string', enum: ['D', 'P'] },
            },
            required: ['title', 'goal', 'why', 'subgoals'],
            additionalProperties: false,
          },
        },
        actions: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              run: { type: 'string' }, seq: { type: 'integer', minimum: 0 }, time: { type: 'string' },
              source: {
                type: 'object',
                properties: {
                  kind: { type: 'string', enum: ['claude-transcript', 'hook', 'door', 'stream-json', 'other'] },
                  line: { type: 'integer' }, tool_use_id: { type: 'string' },
                },
                required: ['kind'],
                additionalProperties: false,
              },
              actor: { type: 'object' }, app: { type: 'object' }, target: { type: 'object' },
              tool: { type: 'string' }, summary: { type: 'string' }, value: { type: 'string' }, timeline_t: { type: 'string' },
              result: { type: 'string', enum: ['ok', 'error', 'unverified'] },
              evidence: { type: 'array', items: { type: 'string' } }, step: { type: 'string' },
            },
            required: ['run', 'seq', 'time', 'source', 'tool', 'summary', 'result'],
            additionalProperties: false,
          },
        },
        setups: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: { range: subjectSchema, promise: { type: 'string' }, arc: { type: 'string' }, class: { type: 'string', enum: ['D', 'P', 'N'] } },
            required: ['range', 'promise'],
            additionalProperties: false,
          },
        },
        payoffs: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: { range: subjectSchema, setup: { type: 'string' }, text: { type: 'string' }, class: { type: 'string', enum: ['D', 'P', 'N'] } },
            required: ['range', 'setup'],
            additionalProperties: false,
          },
        },
        facts: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              platform: { type: 'string' }, text: { type: 'string' },
              source: { type: 'object', properties: { url: { type: 'string' }, title: { type: 'string' } }, additionalProperties: false },
              as_of: { type: 'string' }, measure: { type: 'string', enum: ['export.duration'] },
              min: { type: 'number', minimum: 0 }, max: { type: 'number', minimum: 0 }, supersedes: { type: 'string' },
              asset: { type: 'string' }, range: { type: ['string', 'object'] },
              from_s: { type: ['number', 'string'] }, to_s: { type: ['number', 'string'] },
              in: { type: ['number', 'string'] }, out: { type: ['number', 'string'] },
              kind: { type: 'string', maxLength: 80 }, label: { type: 'string', maxLength: 200 },
              value: {}, raw: {}, confidence: { type: 'number', minimum: 0, maximum: 1 },
              analyzer: { type: 'string', maxLength: 120 }, analyzer_version: { type: 'string', maxLength: 120 }, run: { type: 'string', maxLength: 40 },
              note: { type: 'string', maxLength: 1000 }, class: { type: 'string', enum: ['D', 'P', 'N'] },
            },
            additionalProperties: false,
          },
        },
        range_facts: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              asset: { type: 'string' }, range: { type: ['string', 'object'] },
              from_s: { type: ['number', 'string'] }, to_s: { type: ['number', 'string'] },
              in: { type: ['number', 'string'] }, out: { type: ['number', 'string'] },
              kind: { type: 'string', maxLength: 80 }, label: { type: 'string', maxLength: 200 },
              value: {}, raw: {}, confidence: { type: 'number', minimum: 0, maximum: 1 },
              analyzer: { type: 'string', maxLength: 120 }, analyzer_version: { type: 'string', maxLength: 120 }, run: { type: 'string', maxLength: 40 },
              source: { type: 'string', enum: ['agent'] }, checked: { type: 'string', enum: ['unverified'] },
              note: { type: 'string', maxLength: 1000 }, supersedes: { type: 'string' },
              class: { type: 'string', enum: ['D', 'P', 'N'] },
            },
            required: ['kind'],
            additionalProperties: false,
          },
        },
        fact_checks: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              fact: { type: 'string' }, id: { type: 'string' },
              checked: { type: 'string', enum: ['confirmed', 'rejected', 'confirm', 'reject', 'dispute', 'verify'] },
              action: { type: 'string', enum: ['confirm', 'confirmed', 'verify', 'verified', 'reject', 'rejected', 'dispute', 'disputed'] },
              note: { type: 'string', maxLength: 1000 },
            },
            additionalProperties: false,
          },
        },
        lifts: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              precedent: { type: 'string' }, level: { type: 'string', enum: ['work', 'outlet', 'identity', 'person'] },
              works: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' } },
              precedents: { type: 'array', maxItems: 50, items: { type: 'string' } }, why: { type: 'string' },
            },
            required: ['precedent', 'level', 'works', 'why'],
            additionalProperties: false,
          },
        },
        check_proposals: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              measure: { type: 'string', enum: Object.keys(MEASURES) }, quote: { type: 'string' }, said: { type: 'string' }, precedent: { type: 'string' }, why: { type: 'string' },
              acts: { type: 'array', minItems: 3, maxItems: 50, items: { type: 'string' }, description: 'ids of things the owner did on this film that point the same way, as cut0://acts/<project> lists them ("q12", "k30", "t8"), in place of quote or beside it' },
              heard: { type: 'string', description: 'the heard record ("hd12", cut0://heard/<project>) the quote is from: cut0 checks the quote against it and takes said from it' },
              ...Object.fromEntries(Object.values(MEASURES).flatMap((m) => [...Object.keys(m.params).map((k) => [k, { type: 'number' }]), ...Object.keys(m.lists ?? {}).map((k) => [k, { type: 'array', items: { type: 'string' } }])])),
            },
            required: ['measure'],
            additionalProperties: false,
          },
        },
        conflicts: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: { between: { type: 'array', minItems: 2, maxItems: 5, items: { type: 'string' } }, why: { type: 'string' } },
            required: ['between', 'why'],
            additionalProperties: false,
          },
        },
        references: { type: 'array', minItems: 1, maxItems: 500, items: referenceSchema },
        scenes: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              action: { type: 'string' }, reason: { type: 'string' }, project: { type: 'string' },
              scene: { type: 'string' }, scenes: { type: 'array', items: { type: 'string' } },
              parent: { type: ['string', 'null'] }, after: { type: ['string', 'null'] }, planned_after: { type: ['string', 'null'] },
              at_s: { type: ['number', 'string', 'array'] }, name: { type: 'string' },
              names: { type: 'array', items: { type: 'string' } }, children: { type: 'array', items: { type: 'string' } },
              role: { type: ['string', 'null'] }, line: { type: ['string', 'null'] }, class: { type: 'string', enum: ['D', 'P'] },
            },
            required: ['action', 'reason'],
            additionalProperties: false,
          },
        },
        threads: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              action: { type: 'string' }, name: { type: 'string' }, purpose: { type: 'string' },
              kind: { type: ['string', 'null'] }, thread: { type: 'string' },
              scenes: { type: 'array', items: { type: 'string' } },
              spans: {
                type: 'array',
                items: { type: 'object', properties: { scene: { type: 'string' }, line: { type: 'string' } }, required: ['scene'], additionalProperties: false },
              },
              class: { type: 'string', enum: ['D', 'P'] },
            },
            required: ['action'],
            additionalProperties: false,
          },
        },
        prior_routes: { type: 'array', minItems: 1, maxItems: 500, items: priorRouteSchema },
        withdraw: {
          type: 'array', minItems: 1, maxItems: 500,
          items: { type: 'object', properties: { question: { type: 'string' }, why: { type: 'string' } }, required: ['question', 'why'], additionalProperties: false },
        },
        claims: {
          type: 'array', minItems: 1, maxItems: 500,
          items: {
            type: 'object',
            properties: {
              subject: subjectSchema, predicate: { type: 'string' }, value: {}, confidence: { type: 'number', minimum: 0, maximum: 1 },
              basis: { type: 'string', enum: ['measured', 'judged'] }, how: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } },
              supersedes: { type: 'string' }, class: { type: 'string', enum: ['D', 'P', 'N'] },
            },
            required: ['subject', 'predicate', 'value'],
            additionalProperties: false,
          },
        },
      },
      required: ['project'],
      additionalProperties: false,
    },
    _meta: { 'anthropic/alwaysLoad': true },
  },
  {
    name: 'brief', title: 'Brief for a scene of the film',
    description: 'What to know before working on a scene: the owner\'s standing precedents for that scene, the scenes around it and its topics (each with its scope: one item, a kind of item, or a standing rule, and the owner\'s words marked verbatim or paraphrase; answered names the cut that did what one asked, so keep it done and do not do it again), '
      + 'the shots the owner keeps and the parts he locked (kept_shots, locked_parts, not_to_touch: follow them before you cut), the open decisions, the versions of the scene and of the scenes inside it, each with the owner\'s verdict when he gave one (turned_down marks a no), compact continuity issue counts, and the film\'s scenes. Without scene or topics: every precedent that reaches past one item, and those about the whole film. '
      + 'roles: the agent roles known so far with their recent work titles (give a known role\'s name when the job is the same), and your own role with what it did and was told before. heard: how many messages the owner typed in the agent chats that you have not read, and where to read them. open_asks: the owner\'s open questions you should answer, also those on a part nobody is working on, each with how to answer it.',
    inputSchema: { type: 'object', properties: { project: { type: 'string' }, ...declareProps }, required: ['project'], additionalProperties: false },
    annotations: { readOnlyHint: true },
    _meta: { 'anthropic/alwaysLoad': true },
  },
  {
    name: 'board_post', title: 'Post to the owner\'s board',
    description: 'Post one output for the owner: a preview, comparison, measurement, decision, recipe, critique, design or document. '
      + 'Media are absolute paths of files inside the folders cut0 serves (ingested folders and the owner\'s --footage folders); the door probes them, makes H.264 proxies when needed and serves them only to the board. '
      + 'With scene or topics, the owner\'s standing precedents for them come back in standing. '
      + 'Returns { id, url, line }: give the owner the url. detail by kind: preview {}; comparison { items: [{ media, label }], sync }; '
      + 'measurement { unit, series, about }; decision { type: "taste" | "logistics", question, options: [{ id, label, media: [n] }], recommend, answer: "pick" | "yes-no" | "text", evidence: [post ids] }; '
      + 'recipe { editor, steps: [{ do, why, check, t, media }] } where every step says why and how to check it; critique { issues: [{ severity, where, text }] }; design { sections }; document {} with the text in body. '
      + 'After you explained a word of editing to the owner, keep it for them with detail.learned { name, line, clip or version, from_s, to_s }: one plain line and a moment of this film that shows it, at most 10 s; it plays in Learned. '
      + 'Use key (the same on every retry) so a retry never posts twice, and supersedes to post a new version of your own earlier post.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string' }, kind: { type: 'string', enum: KINDS }, title: { type: 'string' }, body: { type: 'string' },
        media: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, preview: { type: 'string' }, label: { type: 'string' }, hold: { description: 'true, or [[t, t_end], ...]: keep the file, or parts of it, from being shown or served. A hold stays on the file.' } }, additionalProperties: false } },
        made: madeSchema, detail: { type: 'object' }, supersedes: { type: 'string' },
        where: { type: 'object', properties: { section: { type: 'string' }, film_t: { type: ['number', 'null'] }, film_t_end: { type: ['number', 'null'] } }, required: ['section'], additionalProperties: false },
        key: { type: 'string' }, model: { type: 'string', maxLength: 120, description: 'the model you run on, as you know it' }, answers_asks: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' }, description: 'owner ask ids ("k12") this post answers' }, ...declareProps,
      },
      required: ['project', 'kind', 'title', 'made'],
      additionalProperties: false,
    },
    _meta: { 'anthropic/alwaysLoad': true },
  },
  {
    name: 'board_inbox', title: 'Read the owner\'s answers and verdicts',
    description: 'The owner\'s answers and comments on your posts, verdicts on your claims and on the versions you made, and rulings (precedents) on your decisions, verbatim with times, and any version you made that loses a shot the owner keeps or changes a part he locked (keep_broken), after a cursor. Pass the reply\'s next back as after next time and store it with lane_checkpoint. '
      + 'Without after, it starts at your last checkpoint\'s cursor. Authors: owner (on the board) or relayed (the owner\'s chat words, recorded by the lead).',
    inputSchema: { type: 'object', properties: { after: { type: 'integer', minimum: 0 } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
    _meta: { 'anthropic/alwaysLoad': true },
  },
  {
    name: 'lane_checkpoint', title: 'Save where this lane is',
    description: 'Store where your lane is, so a fresh session can pick up with lane_resume. cursor is the next value from your last board_inbox read. Optional project and scene report which part/scene of the film you are actively working on (validated against live project scenes without widening a scoped lane\'s write permissions; pass scene: null to clear).',
    inputSchema: { type: 'object', properties: { done: { type: 'string' }, next: { type: 'string' }, open_questions: { type: 'array', items: { type: 'string' } }, files: { type: 'array', items: { type: 'string' } }, cursor: { type: 'integer', minimum: 0 }, project: { type: 'string' }, scene: { type: ['string', 'null'], description: 'scene id or key you are actively working on (null to clear)' } }, additionalProperties: false },
  },
  {
    name: 'lane_resume', title: 'Pick up a lane',
    description: 'Start of a fresh session: your last checkpoint, your posts and their status, your claims by status, the owner\'s answers, comments and verdicts since your stored cursor, how many shots he keeps and parts he locked in your film (keeps; brief lists them), and how many messages he typed in the agent chats that you have not read (heard: count and where to read them). open_asks: the owner\'s open questions you should answer, each with how. Name the model you run on, and the owner sees it in your lane\'s profile. project: the film you ask about, where you work on several.',
    inputSchema: { type: 'object', properties: { project: { type: 'string' }, model: { type: 'string', maxLength: 120, description: 'the model you run on, as you know it' } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'ingest', title: 'Ingest a folder',
    description: 'Create the project if it is new, add a folder of footage, stills or sound, and start the background jobs: probe, proxies, loudness, motion, sound events, speech (only where speech is heard), Vision and moments. Progress, and what failed with why: read cut0://project/<id>. With retry_failed instead of a folder, queue the project\'s failed jobs again; no finished job is run again. With layer instead of a folder, queue a non-destructive single-layer re-run (vision, sound, speech, motion, loudness, faces, faces-reid, vlm, segment, meta, music, prints) preserving all prior runs for comparison.',
    inputSchema: { type: 'object', properties: { project: { type: 'string' }, folder: { type: 'string', description: 'absolute path of the folder' }, title: { type: 'string' }, reference: { type: 'boolean', description: 'true for reference material, not the project\'s own footage' }, skip: { type: 'array', items: { type: 'string' }, description: 'what to leave out: names of folders or files, or paths inside the folder; # in the name of a file is any number, e.g. frame_#.png' }, derived: { type: 'boolean', description: 'true to ingest frames, thumbnails and editors\' render and proxy folders too (left out by default)' }, retry_failed: { description: 'instead of a folder: true to try again the failed jobs whose cause is put right, or that cut0 now handles; "all" for every failed job; or one cause, as ingest.failures of cut0://project/<id> gives it', type: ['boolean', 'string'], enum: [true, 'all', ...WHYS] }, layer: { type: 'string', enum: ['vision', 'sound', 'speech', 'motion', 'loudness', 'faces', 'faces-reid', 'vlm', 'segment', 'meta', 'music', 'prints', 'shots', 'marks', 'follow'], description: 're-run one analysis layer non-destructively while keeping all previous runs; follow: what moves and who comes and goes, ten times a second, for clips from before it was there' }, assets: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'string' }, description: 'optional subset of asset ids to re-analyse for layer' }, downstream: { type: 'boolean', description: 'when true with layer, also re-run downstream segment jobs' }, pass: { type: 'string', enum: ['clip', 'moment'], description: 'with layer vlm, asked of a model on this Mac: clip describes the whole clip; moment says who does what in each stretch in which something was measured' } }, required: ['project'], additionalProperties: false },
  },
  {
    name: 'export_fcpxml', title: 'Export FCPXML for Final Cut Pro',
    description: 'For the editor: write ranges, in order, as one FCPXML 1.14 sequence to open in Final Cut Pro. For a movie to watch, use deliver. ranges: claim ids, observation ids (e.g. moments), range addresses or {"asset", "in", "out"}. '
      + 'Clip starts sit on each media\'s own frame grid, offsets and durations on the sequence\'s. rate: the sequence rate, else the commonest clip rate. What the owner holds of a range is a gap, as a preview shows it black and silent; warnings say where. The owner opens the file from the board, on the version it is of: name that version, or cut0 finds the one with the same ranges. '
      + 'An export that breaks a standing no of the owner is refused, naming the no by id: leave the change out. '
      + 'A run exports as many versions as the plan the owner agreed to, no more, and each different from the others. '
      + 'A field the tool does not know is refused, not ignored: a range is {"asset", "in", "out"}, with "audioStart" and "audioDuration" for a split edit, and nothing more. '
      + 'A split edit (J cut or L cut): add "audioStart" (where the sound starts, seconds on the asset) and "audioDuration" (how long it runs) to a {"asset", "in", "out"} range. '
      + 'Over the owner\'s own timeline: base is a timeline the owner gave (an FCPXML file from Final Cut Pro, dropped on the board or saved in the folder cut0 watches; "b3", or true for the project\'s newest). '
      + 'With base alone, its items, its version and its base_version, and nothing written. With base and ranges, the ranges are a version and cut0 writes the edits that make the timeline play them, each clip keeping its own footage, titles, effects and markers; '
      + 'with base (its id) and base_version (from the listing) and edits, your own edits of its items: '
      + '{"item", "start", "duration", "audioStart", "audioDuration"} (a trim; start and audioStart in the item\'s own time, as the listing\'s start), {"op": "delete", "item"}, {"op": "blade", "item", "at"} (at in the item\'s own time), '
      + '{"op": "insert", "after", "asset", "in", "out", "audioStart", "audioDuration"} (seconds on the asset), {"op": "move", "item", "after"}. Items listed kept: true, and all inside or connected to them, are carried as they are and never edited. '
      + `Over a base, at most ${MOST_RANGES} ranges or ${MOST_EDITS} edits a call. What cannot be written without loss is refused with why.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string' }, name: { type: 'string' }, title: { type: 'string' }, event: { type: 'string' },
        ranges: {
          type: 'array', minItems: 1, maxItems: MOST_RANGES,
          items: {
            anyOf: [
              { type: 'string', description: 'a claim id, an observation id or a range address' },
              {
                type: 'object', required: ['asset'], additionalProperties: false,
                properties: {
                  asset: { type: 'string' }, in: { type: ['string', 'number'], description: 'seconds on the asset' }, out: { type: ['string', 'number'], description: 'seconds on the asset' },
                  audioStart: { type: ['string', 'number'], description: 'where the sound starts, seconds on the asset (a split edit)' }, audioDuration: { type: ['string', 'number'], description: 'how long the sound runs, seconds' },
                },
              },
            ],
          },
        },
        labels: { type: 'array', items: { type: 'string' } }, rate: { type: 'string', description: 'e.g. "30000/1001" or "25"' },
        version: { type: 'string', description: 'the version this is the file of ("b12"): alone, in place of ranges, it writes what that version plays' },
        answers_notes: { type: 'array', maxItems: 100, items: { type: 'string' }, description: 'owner note ids ("t12") this export answers' },
        dry_run: { type: 'boolean', description: 'true: check everything and write nothing; a dry run is not an export and is not counted' },
        base: { type: ['string', 'boolean'], description: 'the owner\'s timeline to export over: a base id ("b3"), or true for the project\'s newest (for a listing or ranges)' },
        base_version: { type: 'string', description: 'with edits: the base_version the listing gave' },
        cut_list: {
          type: 'object',
          description: 'a full multi-lane editable timeline cut list (alternative to ranges/base): { spine: [clip (with optional audioStart, audioDuration, volume_db, volume_keyframes)|gap|transition], connected?: [{ lane, at_s, asset, in, out, duration?, role?, volume_db?, volume_keyframes?, fade_in_s?, fade_out_s?, label?, markers? }], markers?: [{ at_s, duration_s?, value, kind? }] }. '
            + 'How a clip sits in the frame, on any clip with a picture, each optional; framing in the answer says what came out of it, not_carried what did not:\n'
            + 'framing: "fit" (all of it, with bars), "fill" (frame full, the rest cut off) or "none" (own size), e.g. "fill"\n'
            + 'transform: scale a factor, position [right, up] in percent of the frame\'s height, e.g. {"scale": 1.2, "position": [0, 10]}\n'
            + 'crop: cut off each edge, in percent of the picture\'s own height, e.g. {"top": 10, "bottom": 5}',
          properties: {
            spine: { type: 'array', minItems: 1 },
            connected: { type: 'array' },
            markers: { type: 'array' },
          },
          required: ['spine'],
        },
        edits: {
          type: 'array', maxItems: MOST_EDITS,
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: ['trim', 'delete', 'blade', 'insert', 'move'] }, item: { type: 'string' },
              start: { type: 'string', description: 'a trim: the item\'s own time at its new first frame, as the listing\'s start' }, duration: { type: 'string' },
              audioStart: { type: ['string', 'number'], description: 'a trim: in the item\'s own time; an insert: seconds on the asset' }, audioDuration: { type: ['string', 'number'] },
              at: { type: 'string', description: 'a blade: in the item\'s own time' }, as: { type: 'string' }, after: { type: ['string', 'null'] },
              asset: { type: 'string' }, in: { type: ['string', 'number'], description: 'seconds on the asset' }, out: { type: ['string', 'number'], description: 'seconds on the asset' },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['project'],
      additionalProperties: false,
    },
  },
  SHOW_TOOL,
  OPEN_TOOL,
  FRAMES_TOOL,
  PREVIEW_TOOL,
  LAY_SHOTS_TOOL,
  LOOK_TOOL,
  LISTEN_TOOL,
  DELIVER_TOOL,
  {
    name: 'film_parts', title: 'Group Final Cut projects into parts and versions',
    description: 'Group Final Cut projects from the newest library read into ordered scenes (parts), setting each scene\'s current project and recording all versions as branches with optional labels, one-line direction (1 to 8 words), why, and scene role (1 to 3 words). '
      + 'Either pass parts (full grouping, with optional replace: true and prior_routes) or patch (incremental operations without wiping untouched parts: upsert_part, add_version, set_current, reorder_parts; mutually exclusive with parts and replace). '
      + 'Refused (409) once the owner has chosen, arranged or ruled on scenes on the project.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string' },
        premise: { type: 'string', maxLength: 400, description: 'optional one-sentence film premise' },
        replace: { type: 'boolean', description: 'true to replace an earlier agent-only grouping (never replaces owner-arranged scenes; not valid with patch)' },
        parts: {
          type: 'array', minItems: 1, maxItems: 50,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', maxLength: 200 },
              role: { type: 'string', maxLength: 60, description: 'what this scene does in the story (1 to 3 words)' },
              line: { type: 'string', maxLength: 300, description: 'one short line (1 to 300 characters) saying why this scene is in the story' },
              current: { type: ['string', 'null'], description: 'sequence asset id of the current Final Cut project for this part, or null when not built yet' },
              planned_after: { type: ['string', 'null'], maxLength: 200 },
              class: { type: 'string', enum: ['D', 'P'] },
              versions: {
                type: 'array', maxItems: 50,
                items: {
                  anyOf: [
                    { type: 'string', description: 'sequence asset id' },
                    {
                      type: 'object',
                      properties: {
                        sequence: { type: ['string', 'null'], description: 'sequence asset id (omit or null when state is "not built")' },
                        label: { type: 'string', maxLength: 300 },
                        direction: { type: 'string', maxLength: 120, description: 'one short line (1 to 8 words) on what this version does differently' },
                        why: { type: 'string', maxLength: 8000 },
                        rationale: { type: 'string', maxLength: 8000 },
                        state: { type: 'string', enum: ['done', 'building', 'not built', 'superseded'] },
                        built_s: { type: 'number', minimum: 0 },
                        row: { type: ['string', 'integer'] },
                        held: { type: ['string', 'null'], maxLength: 500 },
                        held_options: heldOptionsSchema, held_about: heldAboutSchema,
                        date: versionDateSchema,
                        verdict: versionVerdictSchema,
                        export: versionExportSchema,
                        duration_s: { type: 'number', minimum: 0 },
                        planned_s: { type: 'number', minimum: 0 },
                        methods: { type: 'array', maxItems: 30, items: methodRefSchema },
                        concepts: { type: 'array', maxItems: 30, items: methodRefSchema },
                        answers_notes: { type: 'array', maxItems: 100, items: { type: 'string' } },
                        reference: refLinkSchema,
                        class: { type: 'string', enum: ['D', 'P'] },
                      },
                      additionalProperties: false,
                    },
                  ],
                },
              },
            },
            required: ['current'],
            additionalProperties: false,
          },
        },
        patch: {
          type: 'array', minItems: 1, maxItems: 50,
          description: 'incremental patch operations (mutually exclusive with parts, replace and prior_routes)',
          items: {
            anyOf: [
              {
                type: 'object',
                properties: {
                  op: { const: 'upsert_part' },
                  scene: { type: 'string', maxLength: 200 },
                  name: { type: 'string', maxLength: 200 },
                  role: { type: 'string', maxLength: 60 },
                  line: { type: 'string', maxLength: 300 },
                  current: { type: ['string', 'null'] },
                  planned_after: { type: ['string', 'null'], maxLength: 200 },
                  class: { type: 'string', enum: ['D', 'P'] },
                  versions: {
                    type: 'array', maxItems: 50,
                    items: {
                      anyOf: [
                        { type: 'string', description: 'sequence asset id' },
                        {
                          type: 'object',
                          properties: {
                            sequence: { type: ['string', 'null'] },
                            label: { type: 'string', maxLength: 300 },
                            direction: { type: 'string', maxLength: 120 },
                            why: { type: 'string', maxLength: 8000 },
                            rationale: { type: 'string', maxLength: 8000 },
                            state: { type: 'string', enum: ['done', 'building', 'not built', 'superseded'] },
                            built_s: { type: 'number', minimum: 0 },
                            row: { type: ['string', 'integer'] },
                            held: { type: ['string', 'null'], maxLength: 500 },
                            held_options: heldOptionsSchema, held_about: heldAboutSchema,
                            date: versionDateSchema,
                            verdict: versionVerdictSchema,
                            export: versionExportSchema,
                            duration_s: { type: 'number', minimum: 0 },
                            planned_s: { type: 'number', minimum: 0 },
                            methods: { type: 'array', maxItems: 30, items: methodRefSchema },
                            concepts: { type: 'array', maxItems: 30, items: methodRefSchema },
                            answers_notes: { type: 'array', maxItems: 100, items: { type: 'string' } },
                            reference: refLinkSchema,
                            class: { type: 'string', enum: ['D', 'P'] },
                          },
                          additionalProperties: false,
                        },
                      ],
                    },
                  },
                },
                required: ['op'],
                additionalProperties: false,
              },
              {
                type: 'object',
                properties: {
                  op: { const: 'add_version' },
                  scene: { type: 'string', maxLength: 200 },
                  sequence: { type: ['string', 'null'] },
                  label: { type: 'string', maxLength: 300 },
                  direction: { type: 'string', maxLength: 120 },
                  why: { type: 'string', maxLength: 8000 },
                  rationale: { type: 'string', maxLength: 8000 },
                  state: { type: 'string', enum: ['done', 'building', 'not built', 'superseded'] },
                  built_s: { type: 'number', minimum: 0 },
                  row: { type: ['string', 'integer'] },
                  held: { type: ['string', 'null'], maxLength: 500 },
                  held_options: heldOptionsSchema, held_about: heldAboutSchema,
                  date: versionDateSchema,
                  verdict: versionVerdictSchema,
                  export: versionExportSchema,
                  duration_s: { type: 'number', minimum: 0 },
                  planned_s: { type: 'number', minimum: 0 },
                  methods: { type: 'array', maxItems: 30, items: methodRefSchema },
                  concepts: { type: 'array', maxItems: 30, items: methodRefSchema },
                  answers_notes: { type: 'array', maxItems: 100, items: { type: 'string' } },
                  reference: refLinkSchema,
                  current: { type: 'boolean' },
                  class: { type: 'string', enum: ['D', 'P'] },
                },
                required: ['op', 'scene'],
                additionalProperties: false,
              },
              {
                type: 'object',
                properties: {
                  op: { const: 'set_current' },
                  scene: { type: 'string', maxLength: 200 },
                  branch: { type: 'string' },
                  sequence: { type: ['string', 'null'] },
                },
                required: ['op', 'scene'],
                additionalProperties: false,
              },
              {
                type: 'object',
                properties: {
                  op: { const: 'reorder_parts' },
                  order: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string', maxLength: 200 } },
                },
                required: ['op', 'order'],
                additionalProperties: false,
              },
            ],
          },
        },
        prior_routes: {
          type: 'array', minItems: 1, maxItems: 20,
          description: 'optional earlier whole-film routes dropped before these parts, with pieces tied to replacement scenes (by new part name or existing scene id/key)',
          items: priorRouteSchema,
        },
      },
      required: ['project'],
      additionalProperties: false,
    },
  },
  {
    name: 'relay', title: 'Relay the owner\'s chat words',
    description: 'Record the owner\'s words from chat, verbatim: verdicts from the lead and from a chat the owner connected, all else from the lead only. '
      + 'Fast batch mode: pass verdicts ([{text, verdict: yes | lock | no | note | rule | correction | reversal, t?, clip?, version?, scope?: work | part | kind | item, part?, kind_of?, topics?, said_at?, class?}]) with project (and optional default version) to relay several owner chat verdicts in one call. '
      + 'Where they name a time in the film ("3:12 too long") or a stretch ("0:20 to 0:27"), give it as t, one verdict for each: cut0 finds the shots and answers say_back; tell them in your own words what is kept and noted, by the time and what is seen there, never by a shot\'s number. A yes keeps a shot, wherever it goes; lock is for "don\'t touch it": that stretch stays whole, as it is. '
      + 'When cut0 gave you a question to ask them, their answer is {verdict: rule | no, suggestion: its id, text: what they said}. '
      + 'With post, as an answer on that post ({post, text, chat_time, and option or yes when the owner picked}); without, as owner words in a project ({project, text, about, context}). '
      + 'With precedent, as one of the owner\'s precedents ({project, precedent: {kind, decision or question, pick, rejected: [{option, reason}], scope: item | kind | rule, kind_of, text, words_kind: verbatim | paraphrase, topics, scene, source: [{file, quote}], said_at}}): '
      + 'record exactly the scope the owner gave, and a paraphrase only ever as scope item. With practice ({project, practice: {guide, step, state, text}}), how a guide\'s step went (state "explained" for the owner explaining a technique in his words). '
      + 'With identity {id, title, about}, outlet {id, identity, platform, title, url}, placement {project, identity, outlet}, override {project or outlet, rule, reason}, arc {identity, destination, words_kind: verbatim, routes: [{text, when}], supersedes}, '
      + 'series {identity, title, about, outlet, playlist}, or reference {level: person | identity | work, identity or project, asset | url | uses, reason, in, out, ai_made, source}: the owner\'s levels, from his words. A precedent relayed stays at level work; only the owner lifts it, and overrides a locked rule. Authored relayed, never owner.',
    inputSchema: {
      type: 'object',
      properties: {
        post: { type: 'string' }, text: { type: 'string', description: 'the owner\'s words, verbatim' },
        chat_time: { type: 'string' }, option: { type: 'string' }, yes: { type: 'boolean' },
        project: { type: 'string' }, version: { type: 'string', description: 'optional default version label (e.g. "film-v7p") for batch verdicts' },
        about: subjectSchema, context: { type: 'string' }, class: { type: 'string', enum: ['D', 'P', 'N'] }, model: { type: 'string', maxLength: 120, description: 'the model that relayed this answer' },
        story: { ...SAID_SHAPE, description: 'what they said of the ways to tell the film (cut0://stories/<project>), with project and text: {choose: a story}, or {story, change: {do: put | out | swap | move, happening, at: its place counted from 0, for: with swap what stands there from now on}}. It makes a story of theirs beside yours' },
        verdicts: {
          type: 'array', minItems: 1, maxItems: 50,
          description: 'batch of owner chat verdicts to relay in one call (authored relayed; it counts at once, nothing waits to be confirmed)',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'owner words, verbatim' },
              t: { type: 'string', maxLength: 40, description: 'the time they named on the clock of the film they were sent, as they said it: "3:12", or a stretch: "0:20 to 0:27". cut0 finds the shot in version, or in the film sent last, and answers which it is.' },
              clip: { type: 'string', maxLength: 17, description: 'the clip in which somebody asks that it stays out (asks_to_stay_out), when the person said whether it may be used: verdict yes, or no when it stays out.' },
              verdict: { type: 'string', enum: ['yes', 'lock', 'no', 'note', 'rule', 'correction', 'reversal'] },
              lets_go: { type: 'string', enum: ['sound', 'all'], description: 'with a reversal at t of a stretch they said not to touch: "sound" where they want it to sound otherwise there and the pictures as they are; left out, it is taken from their words.' },
              suggestion: { type: 'string', maxLength: 200, description: 'the id of the rule cut0 told you to ask them about, once they answered: verdict rule with their yes as text, or no with theirs. Nothing else goes with it. Never without asking them.' },
              version: { type: 'string' },
              scene: { type: 'string' },
              part: { type: 'string' },
              scope: { type: 'string', enum: ['work', 'part', 'kind', 'item', 'rule'] },
              kind_of: { type: 'string' },
              topics: { type: 'array', items: { type: 'string' } },
              context: { type: 'string' },
              said_at: { type: 'string' },
              chat_time: { type: 'string' },
              words_kind: { type: 'string', enum: ['verbatim', 'paraphrase'] },
              class: { type: 'string', enum: ['D', 'P'] },
              supersedes: { type: 'array', items: { type: 'string' } },
              origin: { type: 'string' },
              source: {
                type: 'array',
                items: { type: 'object', properties: { file: { type: 'string' }, quote: { type: 'string' } }, required: ['file', 'quote'], additionalProperties: false },
              },
            },
            required: ['text', 'verdict'],
            additionalProperties: false,
          },
        },
        precedent: {
          type: 'object',
          properties: {
            kind: { type: 'string' }, decision: { type: 'string' }, branches: { type: 'array', items: { type: 'string' } },
            scene: { type: 'string' }, thread: { type: 'string' }, topics: { type: 'array', items: { type: 'string' } },
            question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, pick: { type: 'string' },
            rejected: { type: 'array', items: { type: 'object', properties: { option: { type: 'string' }, reason: { type: 'string' } }, required: ['option'], additionalProperties: false } },
            scope: { type: 'string' }, kind_of: { type: 'string' }, text: { type: 'string' }, words_kind: { type: 'string' },
            supersedes: { type: 'array', items: { type: 'string' } }, cites: { type: 'array', items: { type: 'string' } },
            feeling: { type: 'array', items: { type: 'string' } },
            source: {
              type: 'array',
              items: { type: 'object', properties: { file: { type: 'string' }, quote: { type: 'string' } }, required: ['file', 'quote'], additionalProperties: false },
            },
            origin: { type: 'string' }, said_at: { type: 'string' }, chat_time: { type: 'string' },
            heard: { type: 'string', description: 'the heard record ("hd12") the text quotes: cut0 checks it and takes said_at from it' },
            context: { type: 'string' }, from: { type: 'object' }, class: { type: 'string', enum: ['D', 'P'] },
            level: { type: 'string' }, lock: { type: 'string' },
          },
          additionalProperties: false,
        },
        practice: {
          type: 'object',
          properties: {
            guide: { type: 'string' }, step: { type: 'integer', minimum: 1 },
            state: { type: 'string', enum: ['done', 'stuck', 'done-unaided', 'skipped', 'explained'] },
            fade: { type: 'string', enum: ['full', 'hint', 'label', 'goal'] }, text: { type: 'string' },
          },
          required: ['guide', 'step', 'state'],
          additionalProperties: false,
        },
        identity: {
          type: 'object',
          properties: { id: { type: 'string' }, title: { type: 'string' }, about: { type: 'string' } },
          required: ['id', 'title'],
          additionalProperties: false,
        },
        outlet: {
          type: 'object',
          properties: { id: { type: 'string' }, identity: { type: 'string' }, platform: { type: 'string' }, title: { type: 'string' }, url: { type: 'string' } },
          required: ['id', 'identity', 'platform', 'title'],
          additionalProperties: false,
        },
        placement: {
          type: 'object',
          properties: { project: { type: 'string' }, identity: { type: 'string' }, outlet: { type: ['string', 'null'] } },
          required: ['project', 'identity'],
          additionalProperties: false,
        },
        override: {
          type: 'object',
          properties: { project: { type: 'string' }, outlet: { type: 'string' }, rule: { type: 'string' }, reason: { type: 'string' }, retire: { type: 'string' } },
          additionalProperties: false,
        },
        arc: {
          type: 'object',
          properties: {
            identity: { type: 'string' }, destination: { type: 'string' }, words_kind: { type: 'string', enum: ['verbatim'] },
            routes: {
              type: 'array', maxItems: 10,
              items: { type: 'object', properties: { text: { type: 'string' }, when: { type: 'string' } }, required: ['text'], additionalProperties: false },
            },
            supersedes: { type: 'string' },
          },
          required: ['identity', 'destination', 'words_kind'],
          additionalProperties: false,
        },
        series: {
          type: 'object',
          properties: { identity: { type: 'string' }, title: { type: 'string' }, about: { type: 'string' }, outlet: { type: 'string' }, playlist: { type: 'string' }, supersedes: { type: 'string' }, retire: { type: 'string' } },
          additionalProperties: false,
        },
        reference: referenceSchema,
      },
      additionalProperties: false,
    },
  },
];

export const TEMPLATES = [
  { uriTemplate: 'cut0://project/{id}', name: 'project', description: 'A project: assets, ingest progress, exports, open decisions', mimeType: 'application/json' },
  { uriTemplate: 'cut0://asset/{id}', name: 'asset', description: 'An asset: probe, observations, moments, claims', mimeType: 'application/json' },
  { uriTemplate: 'cut0://range/{asset}/{in}-{out}', name: 'range', description: 'A range of an asset in exact seconds: what was measured and claimed in it', mimeType: 'application/json' },
  { uriTemplate: 'cut0://observation/{id}', name: 'observation', description: 'One observation with its full series', mimeType: 'application/json' },
  { uriTemplate: 'cut0://claim/{id}', name: 'claim', description: 'One claim with the owner\'s verdicts', mimeType: 'application/json' },
  { uriTemplate: 'cut0://post/{id}', name: 'post', description: 'One post on the review board', mimeType: 'application/json' },
  { uriTemplate: 'cut0://decision/{id}', name: 'decision', description: 'A decision put to the owner, its options and status', mimeType: 'application/json' },
  { uriTemplate: 'cut0://precedent/{id}', name: 'precedent', description: 'One of the owner\'s precedents, with its scope, words and sources', mimeType: 'application/json' },
  { uriTemplate: 'cut0://story/{project}', name: 'story', description: 'The film as a tree of scenes in film order, each with what it plays, its choices and their options (versions), who made each and its preview; the threads across scenes and who works where', mimeType: 'application/json' },
  { uriTemplate: 'cut0://story/{project}/{scene}', name: 'story of a scene', description: 'One scene of the film and the scenes inside it, as in the story', mimeType: 'application/json' },
  { uriTemplate: 'cut0://scene/{project}/{scene}', name: 'scene laid out', description: 'One scene\'s cut as ranges: each item with its time in the scene and the film, its media and file ranges, its lane and what it is connected to', mimeType: 'application/json' },
  { uriTemplate: 'cut0://film/{project}', name: 'film projects', description: 'The Final Cut projects of the newest library read and the likely sections of the film, in order', mimeType: 'application/json' },
  { uriTemplate: 'cut0://compare/{project}/{a}/{b}', name: 'compare', description: 'Exact A/B diff between two branches, exports, scenes or sequences: added, removed, reordered and trimmed clips, pacing, beat alignment and loudness deltas', mimeType: 'application/json' },
  { uriTemplate: 'cut0://sent-films/{project}', name: 'sent films', description: 'Every sent film in order, parent link, current flag, and what the owner was told (host paths stripped)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://so-far/{project}', name: 'where the film stands', description: 'One page for a chat that did not make the film so far: what it is about, the newest cut and what was said of it, what was left unfinished, what has to stay, what was tried and decided, and the next step', mimeType: 'application/json' },
  { uriTemplate: 'cut0://so-far/{project}/{what}', name: 'where the film stands, one kind of it whole', description: 'In lines to read. what: said (what they said of each cut and what became of it; ?cut=), shots (what they want of each shot of the newest cut; ?part=), tried (versions that were tried, with their words), decided (what they answered and turned down; ?about=<words> before you ask them something), left (what was begun and not sent)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://sent-compare/{project}/{a}/{b}', name: 'sent compare', description: 'Shot, credits-photo, and repeat diff between two sent cuts or the working cut', mimeType: 'application/json' },
  { uriTemplate: 'cut0://film-shape/{project}/{cut}', name: 'film shape', description: 'The shape of a sent cut (the newest where none is named), measured against itself: where it builds, rests, turns and is highest and what the song does there, each with its numbers; the longest stretches with nothing new; what is seen twice; what comes back after a long time away; and what agents said it sets up and pays off', mimeType: 'application/json' },
  { uriTemplate: 'cut0://fits/{project}/{cut}', name: 'what fits here', description: 'For a place in a cut (the newest where none is named; ?after=<shot> or ?before= or ?instead_of=), the best few pieces of the footage with their exact seconds and why each fits: time, movement over the cut, where one looks, size, light, who is in it, the song at that second, what is not used yet. How much each kind counts comes from the cuts this person made. ?need=<what is wanted there, in words>. Says so when nothing fits well', mimeType: 'application/json' },
  { uriTemplate: 'cut0://repeats/{project}', name: 'repeats', description: 'Whole-film clip, near-overlap, and photo repeat measurements (neutral unless owner ruled)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://continuity/{project}', name: 'continuity', description: 'Local craft and continuity checks across a project or version (?version=<ref>&loudness_lu=<n>): duplicate footage, adjacent same-moment clips, weak drop picks, quick song fade cuts, camera clashes, placeholders in done/exported parts, flash frames, gaps, loudness jumps and beat sync', mimeType: 'application/json' },
  { uriTemplate: 'cut0://continuity/{project}/{scene}', name: 'continuity of a scene', description: 'Local craft and continuity checks for one scene and the scenes inside it', mimeType: 'application/json' },
  { uriTemplate: 'cut0://moments/{project}', name: 'ranked moments', description: 'Action-peak moments with setup_s, peak_s, payoff_s, and 1-5 score_5 ranked by climax (?from=&to=&max_s=&in_film=false&sort=climax&min_score=&limit=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://seconds/{project}/{clip}', name: 'the seconds of a clip', description: 'Which few seconds of one clip to take for a place of so many (?long=3&most=3), each with why, and what happens in it when: who comes in and goes out, when the camera settles, where a movement begins and peaks, who looks at the camera, what is said, a laugh and what came before it', mimeType: 'application/json' },
  { uriTemplate: 'cut0://coverage/{project}', name: 'footage coverage', description: 'Per-layer footage analysis coverage, broken down by source as the files say (camera make and model, codec, container, interlaced) (?prefix=<file name start>&source=<key>&layer=&missing_only=true)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://copies/{project}', name: 'linked copies', description: 'Duplicate and lower-resolution copy groups preferring the highest-quality canonical copy (?asset=<aid>)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://ledger/{project}', name: 'used-moments ledger', description: 'Used source ranges per version of every part, cross-part moment claims, duplicate ranges across parts, and unused moments scored 4-5 (?view=all|unused|duplicates|version|claims&version=&part=&min_score=4&limit=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://shots/{project}/{version}', name: 'version shots storyboard', description: 'Ordered shots in film order with source in/out, film frames, action frame still, and exact 16:9 crop band for portrait clips', mimeType: 'application/json' },
  { uriTemplate: 'cut0://export-checks/{project}', name: 'export checks', description: 'Deduplicated plain-English export findings (silent stretches, per-part loudness, black frames, off-beat cuts, fade in speech, music stopping early after a join)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://people-moments/{project}', name: 'people per moment', description: 'Unnamed stable person_key per moment (in_frame, featured, speaking, strangers, me_alone once faces.me is set)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://speech-meta/{project}', name: 'speech timings and flags', description: 'Class D speech line start/end, delivery (to_camera vs background), and mentions_person_name flag with share.speech still off (zero transcript words)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://flags/{project}', name: 'proposed flags', description: 'Proposed time-ranged flags (number_plate, readable_sign, private_talk, food, strangers); proposals only, never auto-holds', mimeType: 'application/json' },
  { uriTemplate: 'cut0://happenings/{project}', name: 'happenings', description: 'The film as what happened in it: clips filmed in one go, each with a title, what happens, who by how they look, its best seconds, and whether anybody looked at it; cut0://happenings/{project}/<happening> has its clips', mimeType: 'application/json' },
  { uriTemplate: 'cut0://places/{project}', name: 'inferred places', description: 'Clip places including chronological neighbor inference for clips without GPS, marked inferred: true with inferred_from provenance', mimeType: 'application/json' },
  { uriTemplate: 'cut0://song-maps/{project}', name: 'song maps and joins', description: 'Structured song maps (real starts, bars, beats, downbeats, sections, vocal entries, hits) and part-boundary song joins (L-cut, pre-lap, ring-out, continuation)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://edit-table/{project}/{version}', name: 'edit table and pre-FCP checker', description: 'First-class edit table rows with pre-Final Cut checks (overlaps, gaps, source lengths, rate conform, duplicate clips, real song starts, boundary continuity, speech fades, duplicate sound beds)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://heard/{project}', name: 'what the owner typed', description: 'What the owner typed in followed agent chats, kept only where the owner turned heard on: id, time, the version it is guessed to be about, and the text (redacted), newest first. Unconfirmed words, not rules; quote one in a rule suggestion or ruling with heard: "<id>" and cut0 checks the quote. Refused to a run\'s token, and to a lane whose work is in another film.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://taste/{project}/{version}', name: 'owner taste warnings', description: 'Advisory, never blocking: what the owner\'s taste checks that reach this work find in a version, and what open check proposals would find (standing false). Empty when there are none.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://movie-compare/{project}/{version}', name: 'what really changed in the movie', description: 'Stored comparison of a version\'s movie with the version before, by pairs of stretches: changed_not_said first, then said_not_changed, as_said, stretches no pair covers, gone, finished pieces missing, and effects a list promises that the movie does not show. Empty (stored: false) until the version\'s movie appears.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://acts/{project}', name: 'what the owner did', description: 'The owner\'s acts on a film, newest first (?kind=&before=&limit=): shots kept, parts locked, shots asked back, versions picked or judged, suggestions dropped, clips named, each as a fact with what was measured of it and what stood beside it. No conclusion in it. Cite at least three ids as acts in check_proposals to suggest a rule.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://learning/{project}', name: 'does it get better', description: 'For each standing rule of the owner\'s, how many shots broke it in each version measured since he gave it, part by part in time order (?rule=<check> for one rule with its versions), and each note he gave more than once with how often and when. Counts, no trend; fewer than three versions of a part say too few.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://history/{project}/{part}', name: 'version history of a part', description: 'Each version of a part in order: its line, what changed against its parent, the owner\'s verdict, its export, and what it broke of the owner\'s standing rules (counts and rule names). Advisory, never blocking.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://readback/{project}/{version}', name: 'FCP readback comparison', description: 'Read-only comparison of what Final Cut stored (from library copies only) vs intended frames, speeds, and audio levels', mimeType: 'application/json' },
  { uriTemplate: 'cut0://resolve/{project}/{sequence}', name: 'resolve timecode', description: 'Resolve a timecode (?t=<seconds or HH:MM:SS:FF>) on a sequence, branch, export, scene or film to the exact clip, source range, project row, scene and version', mimeType: 'application/json' },
  { uriTemplate: 'cut0://references/{project}', name: 'reference metrics', description: 'Measured editing metrics for reference videos in a project (?asset=&version=): shot lengths, beat-cut share, song changes, opening and ending profiles, plus numeric comparison against a version', mimeType: 'application/json' },
  { uriTemplate: 'cut0://problems/{project}/{version}', name: 'what is wrong with a version or a cut', description: 'Every finding on one version of a part, or on a whole cut that was sent (by its name), in one list: what blocks first, then by time, each with its source (cut checks, movie, edit table, the owner\'s checks, locked parts and taste)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://critic/{project}/{version}', name: 'critic review', description: 'Critic stage review of a version against craft checks and project references (?reference=), returning pass/hold verdict, blocking and advisory findings, and hold reason', mimeType: 'application/json' },
  { uriTemplate: 'cut0://faces/{project}', name: 'who is in a clip, and where else', description: '?clip=<clip>[&at_s=]: who is in a clip you know and in which others, surely or only likely, and whether the film plays those; ?person= for somebody known. Without: the unnamed people found in the footage (?version=&end_s=), whether everyone is in a version and who is held at the end (off unless setting vision.faces is true)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://presence/{project}', name: 'screen time presence', description: 'Seconds on screen per person, place, and object across the film, each part, each version, and unused footage (optional ?version=&scene=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://presence/{project}/{version}', name: 'version screen time presence', description: 'Seconds on screen per person, place, and object in one version, also one that is only a list of shots, and what changed beside the version before it', mimeType: 'application/json' },
  { uriTemplate: 'cut0://assemble/{project}/{song}', name: 'beat-locked assembly', description: 'Deterministic beat-locked rough-cut assembly (?from=&to=&reference=&max_s=&in_film=&target_shot_s=&start_s=&end_s=&limit=&speech_aware=&split_edits=&split_s=&duck_music=&duck_db=) pairing ranked climax moments to song beats and marks with speech-pause cutting, J/L-cut split edits, and dialogue music ducking, emitting a cut_list ready for export_fcpxml', mimeType: 'application/json' },
  { uriTemplate: 'cut0://explain/{project}', name: 'explain film', description: 'Glass-box explanation of the film (?version=&compare_to=&clip=): premise, ordered arc of parts, craft methods with plain-English definitions, blind-audition-safe reasons (stated/hidden/missing), answered and open owner notes, owner verdicts, structured changed_since_last diff, and on-demand clip detail', mimeType: 'application/json' },
  { uriTemplate: 'cut0://explain/{project}/{version}', name: 'explain version', description: 'Glass-box explanation of one version of the film (?compare_to=&clip=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://facts/{project}', name: 'range facts', description: 'Unified range fact search (?asset=&kind=&label=&q=&source=&checked=&from_s=&to_s=&include_measured=&analyzer=&version=&run=&include_history=&limit=) combining stored open-vocabulary range facts and measured time-ranged layers with raw measurements and analyzer provenance', mimeType: 'application/json' },
  { uriTemplate: 'cut0://footage/{project}', name: 'compound footage query', description: 'One search over the footage: the words each shot is described with, how many people are in it, when and where (?q=&people=none|one|two|more&faces=&time_of_day=morning|afternoon|evening|night&place=), together with what was measured (?view=ranges|clips|laughs|takes|angles|retakes|beats|concepts|people&seen=&sound=&person=&camera_motion=&framing=&no_speech=&speech_q=&vlm_q=&vlm_backend=cloud|local&visual_q=&device=&day=&folder=&since=&in_film=&min_aesthetics=&min_lufs=&max_lufs=&min_motion=&max_motion=&no_clipping=&has_stutter=&not_seen=&concept=&window_s=&sort=relevance|visual|opening|aesthetics|motion|loudness|duration|time&limit=) intersecting time-ranged facts, VLM shot descriptions, and local SigLIP 2 visual search with raw measurements and analyzer provenance', mimeType: 'application/json' },
  { uriTemplate: 'cut0://analyzers/{project}', name: 'analyzer inventory and run diff', description: 'List every analyzer and version that produced observations or range facts in a project (?layer=&asset=&extractor=&limit=), and compare two runs (?run_a=&run_b=) non-destructively', mimeType: 'application/json' },
  { uriTemplate: 'cut0://stories/{project}', name: 'ways to tell the film', description: 'The stories offered for the film, each an order of happenings with what it does and costs, what the person changed or chose, and the story of the newest cut', mimeType: 'application/json' },
  { uriTemplate: 'cut0://stories/{project}/{story}', name: 'one way to tell the film', description: 'One story; how in its place: how an order is found in what was filmed', mimeType: 'application/json' },
  { uriTemplate: 'cut0://story-plan/{project}', name: 'story and songs plan', description: 'Owner-agreed story premise, planned parts in order, and chosen songs linked to cut0 song maps (zero lyrics)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://batches/{project}', name: 'batches', description: 'Durable unattended batches for a project with live progress, shard fan-out status (shards_done, clips_done, active_runs, eta_s, reported_cost_usd), and task counts', mimeType: 'application/json' },
  { uriTemplate: 'cut0://batches/{project}/{batch}', name: 'batch detail', description: 'One durable batch with per-task progress and shard status', mimeType: 'application/json' },
  { uriTemplate: 'cut0://speech/{project}', name: 'speech search', description: 'Catalogue-wide structured speech search (?q=&asset=&speaker=&takes=1&limit=) returning exact word-level [in_s, out_s], unnamed speaker turn, who says it where the pictures settle that, context snippet, and how clear the line is said; takes=1: what is said more than once, with each take (share.speech and hold gated)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://notes/{project}', name: 'owner notes', description: 'Open and answered time-anchored owner notes (?scene=&status=open|answered|all) grouped per part with whole-film pin and answering version linkage', mimeType: 'application/json' },
  { uriTemplate: 'cut0://notes/{project}/{scene}', name: 'scene owner notes', description: 'Open and answered time-anchored owner notes for one scene (?status=open|answered|all)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://precedents/{project}/{scene}', name: 'precedents', description: 'The owner\'s precedents for a scene: on it, the scenes around it and the whole film, live ones first', mimeType: 'application/json' },
  { uriTemplate: 'cut0://levels/{project}', name: 'levels', description: 'Where a work sits: its identity, outlet and person records, arcs, series, open setups, checks, overrides and conflicts, each labelled with its level', mimeType: 'application/json' },
  { uriTemplate: 'cut0://identity/{id}', name: 'identity', description: 'An identity (a brand): its outlets, works, arc, series, rules, setups and look book', mimeType: 'application/json' },
  { uriTemplate: 'cut0://bible/{identity}', name: 'bible', description: 'An identity\'s bible as read-only Markdown', mimeType: 'text/markdown' },
  { uriTemplate: 'cut0://role/{role}', name: 'role', description: 'An agent role: its mark, its works, the precedents pushed to it and the records it changed', mimeType: 'application/json' },
  { uriTemplate: 'cut0://checks/{project}', name: 'checks', description: 'The owner\'s checks for a project: measurable rules run on proposals of ranges and on exports', mimeType: 'application/json' },
  { uriTemplate: 'cut0://branch/{id}', name: 'branch', description: 'A version of a scene of the film: its ranges in order, parent and rationale', mimeType: 'application/json' },
  { uriTemplate: 'cut0://concept/{id}', name: 'concept', description: 'An editing concept: definition, aliases, broader and related ones, Final Cut steps, examples', mimeType: 'application/json' },
  { uriTemplate: 'cut0://skill/{heading}', name: 'one part of how to work with cut0', description: 'One part of how to work with cut0, by its heading, such as search or music; cut0://skill/parts lists them', mimeType: 'text/markdown' },
  { uriTemplate: 'cut0://md/{project}/{view}', name: 'markdown', description: 'A read-only Markdown view: brief, precedents, decisions, bible or glossary', mimeType: 'text/markdown' },
];
export const FIXED = [
  { uri: 'cut0://ask', name: 'what you can ask', description: 'What an agent can ask cut0, by what it wants to do: find footage, check a version, hear the owner', mimeType: 'application/json' },
  { uri: 'cut0://vocabulary', name: 'vocabulary', description: 'Feeling words, topic names, scene names, and concept names and aliases, for writing find phrasings. No records.', mimeType: 'application/json' },
  { uri: 'cut0://limits', name: 'limits', description: 'How many ranges a version and a decision option carry in propose, and how many ranges or edits one export carries', mimeType: 'application/json' },
  { uri: 'cut0://concepts', name: 'concepts', description: 'Every editing concept, by id', mimeType: 'application/json' },
  { uri: 'cut0://md/glossary', name: 'glossary', description: 'The concepts as a read-only Markdown glossary', mimeType: 'text/markdown' },
  { uri: 'cut0://skill', name: 'skill', description: 'How to work with cut0, for agents', mimeType: 'text/markdown' },
];

const rpcError = (id, code, message, data) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });
const decodeHeader = (v) => {
  const m = /^=\?base64\?(.*)\?=$/.exec(v ?? '');
  return m ? Buffer.from(m[1], 'base64').toString('utf8') : v;
};

function toolResult(structured) {
  const content = [{ type: 'text', text: JSON.stringify(structured) }];
  for (const item of structured?.items ?? []) if (item?.uri) content.push({ type: 'resource_link', uri: item.uri, name: item.id, description: item.line });
  return { content, structuredContent: structured, isError: false };
}
function toolRefusal(e) {
  // What only the owner can turn on is nothing to fix and call again: it is told in one line.
  const text = e.problems.length === 1 && e.problems[0].field === FRAMES ? `Refused: ${e.problems[0].fix}`
    : `Refused. ${e.mend ?? 'Fix and call again'}:\n${e.problems.map((p) => `- ${p.field}: ${p.fix}`).join('\n')}${e.ask ? `\nHow it is given: read ${e.ask}` : ''}`;
  return { content: [{ type: 'text', text }], structuredContent: { error: 'refused', ...(e.mend ? { mend: e.mend } : {}), problems: e.problems, ...(e.ask ? { ask: e.ask } : {}) }, isError: true };
}

// What a tool gives back as the answer of tools/call. show_footage says it in plain lines, for a
// chat that shows no view as much as for the agent; look_at_frames adds its pictures here, the only
// place they are given.
const answerOf = (name, out, ctx, door) => (name === SHOW_TOOL.name
  ? { content: [{ type: 'text', text: showLines(out, { views: ctx.views === true }) }], structuredContent: out, isError: false }
  : name === FRAMES_TOOL.name ? framesContent(out, door.framesOf(out.id)) : toolResult(out));

// Handle one JSON-RPC message. Returns { status, body, headers } (body undefined for 202).
export async function handleMcp({ msg, headers, door, ctx }) {
  if (Array.isArray(msg)) return { status: 400, body: rpcError(null, -32600, 'Batches are not supported: send one JSON-RPC message per request.') };
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    if (msg && msg.jsonrpc === '2.0' && msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) return { status: 202 };
    return { status: 400, body: rpcError(msg?.id, -32600, 'Invalid request: expected a JSON-RPC 2.0 message with a method.') };
  }
  const { id, method } = msg;
  const params = msg.params ?? {};
  if (id === undefined) return { status: 202 };
  const meta = params._meta ?? {};
  const header = headers['mcp-protocol-version'];
  const modern = meta[`${P}protocolVersion`] !== undefined || header === MODERN || method === 'server/discover';
  const views = modern ? showsViews(meta[`${P}clientCapabilities`]) : VIEWS_SESSION.test(String(headers['mcp-session-id'] ?? ''));
  ctx = { ...ctx, views };
  const mine = door.toolsFor(ctx);
  const tools = TOOLS.filter((t) => mine.includes(t.name));

  if (!modern) {
    // 2025-11-25 and earlier: initialize, then stateless requests in that revision.
    if (method === 'initialize') {
      const asked = params.protocolVersion;
      return {
        status: 200,
        ...(showsViews(params.capabilities) ? { headers: { 'mcp-session-id': `ui-${crypto.randomUUID()}` } } : {}),
        body: {
          jsonrpc: '2.0', id,
          result: { protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: { listChanged: false }, resources: {}, extensions: EXTENSIONS }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS },
        },
      };
    }
    if (header !== undefined && !LEGACY.includes(header)) {
      return { status: 400, body: rpcError(id, -32022, 'Unsupported protocol version', { supported: SUPPORTED, requested: header }) };
    }
    const out = await serve(method, params, { tools, door, ctx, legacy: true });
    return { status: 200, body: out.error ? { jsonrpc: '2.0', id, error: out.error } : { jsonrpc: '2.0', id, result: out.result } };
  }

  // 2026-07-28: validate the per-request metadata and the mirrored headers.
  const version = meta[`${P}protocolVersion`];
  if (typeof version !== 'string') return { status: 400, body: rpcError(id, -32602, `Invalid params: _meta["${P}protocolVersion"] is required.`) };
  if (version !== MODERN) return { status: 400, body: rpcError(id, -32022, 'Unsupported protocol version', { supported: SUPPORTED, requested: version }) };
  if (meta[`${P}clientCapabilities`] === undefined) return { status: 400, body: rpcError(id, -32602, `Invalid params: _meta["${P}clientCapabilities"] is required.`) };
  const mismatch = (what) => ({ status: 400, body: rpcError(id, -32020, `Header mismatch: ${what}`) });
  if (header !== version) return mismatch(`MCP-Protocol-Version header ${header ?? '(missing)'} does not match the body's ${version}`);
  if (headers['mcp-method'] !== method) return mismatch(`Mcp-Method header ${headers['mcp-method'] ?? '(missing)'} does not match the body's ${method}`);
  const nameOf = method === 'tools/call' ? params.name : method === 'resources/read' ? params.uri : undefined;
  if (nameOf !== undefined && decodeHeader(headers['mcp-name']) !== nameOf) return mismatch(`Mcp-Name header does not match the body's ${nameOf}`);
  const modernCtx = { ...ctx, client: meta[`${P}clientInfo`] ?? null };
  const out = await serve(method, params, { tools, door, ctx: modernCtx, legacy: false });
  if (out.error) return { status: out.error.code === -32601 ? 404 : 200, body: { jsonrpc: '2.0', id, error: out.error } };
  return { status: 200, body: { jsonrpc: '2.0', id, result: { resultType: 'complete', ...out.result, _meta: { [`${P}serverInfo`]: SERVER_INFO } } } };
}

async function serve(method, params, { tools, door, ctx, legacy }) {
  const notFound = legacy ? -32002 : -32602;
  // A run's token: only the methods bound.mjs opens to it.
  if (door.gate && !door.gate.mcp(method, door.boundOf(ctx))) return { error: { code: -32601, message: `Method not found: ${method}.` } };
  switch (method) {
    case 'server/discover':
      return { result: { supportedVersions: SUPPORTED, capabilities: { tools: {}, resources: {}, extensions: EXTENSIONS }, instructions: INSTRUCTIONS } };
    case 'ping':
      return { result: {} };
    case 'tools/list':
      // The short list; the whole text of each is at cut0://ask/<tool> (tool-list.mjs).
      return { result: { tools: tools.map(shortTool) } };
    case 'tools/call': {
      const name = params.name;
      if (!tools.some((t) => t.name === name)) return { error: { code: -32602, message: `Unknown tool: ${name}.${whatTools(name, tools.map((t) => t.name))}` } };
      try {
        return { result: answerOf(name, await door.call(name, ctx, params.arguments), ctx, door) };
      } catch (e) {
        if (e instanceof Refusal || e?.name === 'Refusal') return { result: toolRefusal(e) };
        return { result: { content: [{ type: 'text', text: e.withheld ? e.message : diskFull(e) ? FULL_LINE : `The door failed: ${door.scrub(e.message)}` }], isError: true } };
      }
    }
    case 'resources/list':
      try {
        const { projects } = await door.read(ctx, 'cut0://projects');
        return { result: { resources: [{ uri: 'cut0://projects', name: 'projects', mimeType: 'application/json' }, ...FIXED, ...projects.map((p) => ({ uri: p.uri, name: p.id, title: p.title, mimeType: 'application/json' }))] } };
      } catch (e) {
        return { error: { code: -32603, message: door.scrub(e.message) } };
      }
    case 'resources/templates/list':
      return { result: { resourceTemplates: TEMPLATES } };
    case 'resources/read':
      try {
        if (params.uri === VIEW_URI) {
          const page = door.chatPage(ctx);
          return page ? { result: { contents: [page] } } : { error: { code: notFound, message: `No resource ${VIEW_URI} for this token.` } };
        }
        const out = await door.read(ctx, params.uri);
        if (out?.mimeType === 'text/markdown') return { result: { contents: [{ uri: params.uri, mimeType: 'text/markdown', text: out.markdown }] } };
        return { result: { contents: [{ uri: params.uri, mimeType: 'application/json', text: JSON.stringify(out) }] } };
      } catch (e) {
        // A uri refused for carrying a secret key is not echoed back.
        if (e instanceof Refusal) return { error: { code: e.status === 404 ? notFound : -32602, message: e.problems.map((p) => p.fix).join(' '), ...(e.problems.some((p) => p.field === 'arguments') ? {} : { data: { uri: params.uri } }) } };
        return { error: { code: -32603, message: door.scrub(e.message) } };
      }
    default:
      return { error: { code: -32601, message: `Method not found: ${method}. This server offers server/discover, tools/list, tools/call, resources/list, resources/templates/list and resources/read.` } };
  }
}
