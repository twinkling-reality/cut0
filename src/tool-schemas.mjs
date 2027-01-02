// Complete tool descriptions and deep parameter schemas served on demand at cut0://ask/<tool>
// and cut0://ask/<tool>/<field>, and used by the door for deep unknown-field validation.
// Slim MCP-facing tool definitions live in mcp.mjs (TOOLS).
import { SAID_SHAPE, STORIES_FIELD, STORIES_SHAPE } from './door-tools/stories.mjs';
import { KINDS, HOW, BASIS } from './posts.mjs';
import { LOOKUP_TOOL } from './frame-lookup.mjs';
import { PREVIEW_TOOL } from './previews.mjs';
import { LAY_SHOTS_TOOL } from './door-tools/lay-shots.mjs';
import { LOOK_TOOL } from './door-tools/look.mjs';
import { TASTE_TOOL } from './like-before.mjs';
import { MOST_EDITS, MOST_RANGES } from './fcp/export.mjs';
import { MOST_MEDIA_ITEMS } from './limits.mjs';
import { MOST_ABOUT } from './question-fields.mjs';
import { LISTEN_TOOL } from './listen.mjs';
import { PIECES } from './footage/sentence.mjs';
import { DELIVER_TOOL } from './deliver.mjs';
import { MEASURES } from './learning.mjs';
import { WHYS } from './ingest/why.mjs';
import { ASK_LINE } from './ask-map.mjs';
import { FRAMES_TOOL } from './frames.mjs';
import { SHOW_TOOL, OPEN_TOOL } from './chat-view.mjs';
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
// A place of a film that the person liked or turned down (places.mjs).
const clockSchema = { type: ['number', 'string'], description: 'seconds, or the clock as they read it: "1:51"' };
const placeSchema = {
  type: 'object',
  description: 'a place of this film that the person liked or turned down, as you understood it: reason says in one sentence what makes it work, or why it does not. Without cut and file: what several of their words have in common',
  properties: {
    name: { type: 'string', maxLength: 40, description: 'what they call it, in 1 to 5 words' },
    cut: { type: 'string', description: 'the cut they were sent that it is in' }, file: { type: 'string', description: 'or the movie it is in, as a path inside the folder of the film' },
    from: clockSchema, to: clockSchema,
    said: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string' }, description: 'ids of what they said of it' },
    where: { type: 'string', enum: ['opening', 'change', 'ending', 'moment'], description: 'which place of a film it is; left out, cut0 tells it by their words and its time' },
    liked: { type: 'boolean', description: 'only where none of their words is a yes or a no: how you read them' },
    steps: { type: 'array', maxItems: 10, items: { type: 'object', properties: { t: clockSchema, what: { type: 'string', maxLength: 90 } }, required: ['t', 'what'], additionalProperties: false }, description: 'what happens in it, by the clock of the film' },
    made: { type: 'object', properties: { with: { type: 'string', maxLength: 60 }, file: { type: 'string' }, guide: { type: 'string' } }, additionalProperties: false, description: 'how it was made: the program, the working file inside the folder of the film, the guide that says it step by step' },
    after: { type: 'string', description: 'the try before it that it came out of' },
    like: { type: 'string', description: 'the place they liked that it was built like, by its id: one of this film, or one that taste gave you' },
    idea: { type: 'string', maxLength: 48, description: 'what it is one try of, in 1 to 6 words; tries of one idea have the same' },
  },
  additionalProperties: false,
};
const referenceSchema = {
  type: 'object',
  properties: {
    level: { type: 'string', enum: ['person', 'identity', 'work'] }, project: { type: 'string' }, identity: { type: 'string' },
    asset: { type: 'string' }, url: { type: 'string' }, uses: { type: 'string' }, reason: { type: 'string' },
    place: placeSchema,
    in: { type: 'number', minimum: 0 }, out: { type: 'number', minimum: 0 }, ai_made: { type: 'boolean' },
    source: { type: 'string' }, supersedes: { type: 'string' }, retire: { type: 'string' },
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

export const FULL_TOOLS = [
  {
    name: 'find', title: 'Find in the project memory',
    description: 'Search claims, observations (labels, speech, moments, held frames), owner words, board posts and story records (decisions, precedents, branches, concepts, steps, guides) by words, or list them by filters. '
      + 'With project and phrasings, items are the shots that fit best, one a clip, whatever footage type is named, and records the story records; with the type of a story record it is the other way round, and the shots stand in shots. A phrasing is a plain sentence: how many people, who, where, on which day and at what time, how loud, how calm or wild, in what light, how the camera moves, how near, whether somebody speaks, what is said, what is heard, what must not be there and whether the film has it are read out of it and must all be so, and what is left is looked for in what every shot is described as and recognised as. Quiet, loud, calm, wild, bright and dark are held against this footage. Every shot has its seconds and why; near are shots with only a part of it, and without says what each lacks. asked says how each piece was understood, what could not be looked for, and pieces: change them and send them back as pieces to ask again. Several phrasings are one thing said in several ways (what it is called, what one sees, what one hears; for a rule, words from cut0://vocabulary), and a shot needs only one of them. looked says how much of the footage was looked through and how much was not, and next what could still find it. '
      + 'With scene or topics, the owner\'s standing precedents for them come back in standing, found without searching. Returns ids, one line each, and cut0:// addresses for read. When it covers words the owner has not shared with you, line says they were not searched.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'words to look for. With project and no type: shots, as for a phrasing, and in records what else has all of the words. Else records that have them all; the last may be the start of a word' },
        phrasings: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string' }, description: 'one sentence with all you look for, or several ways of saying it, by its name and by what one sees and hears; of several, a shot or a record needs only one, and some of its words' },
        pieces: { type: 'object', description: 'with project: the question taken apart, in place of a sentence or beside one, by the names asked.pieces gives; each must be so', properties: Object.fromEntries(Object.entries(PIECES).map(([k, description]) => [k, { description }])) },
        album: { type: 'object', description: 'with project: is all of an album here, by names with no ending. The names of its files, or how many it has and the folder it was saved to. Nothing is downloaded', properties: {
          names: { type: 'array', maxItems: 10000, items: { type: 'string' } }, count: { type: 'integer', minimum: 1 }, folder: { type: 'string', description: 'the name of a folder of the film' },
        }, additionalProperties: false },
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
    name: 'propose_many', title: 'Propose up to 50 clip claims or labels in one call',
    description: 'Submit up to 50 clip proposals, labels (range_facts), moment claims, or proposal bundles in one call. A claim or label that is wrong is not written and comes back in left_out with its number and reason, while the others are written. An invalid bundle, held media or a scope this key does not have refuses the whole call.',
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
      + 'guides {title, goal, why, subgoals: [{label, steps: [{do, why, check}]}], made: {clips, file, ai_made, principle}} (made: the clips that came out of it, the tries before too, and the working file, or the folder with all that made it, by its place in the film\'s folder, so that what they like of it is told with how it was made; principle: what makes it work, in one sentence that says nothing of its look, as far as their words show it, else left out); actions {run, seq, time, source, tool, summary, result}; '
      + 'setups {range, promise, arc} (what a moment sets up, open until paid); payoffs {range, setup, text} (in a work of the same identity); '
      + 'facts {platform, text, source: {url, title}, as_of, measure, min, max, supersedes} (platform facts, not taste); lifts {precedent, level, works | asked, precedents, why} (ask the owner to lift a precedent to outlet, identity or person level, citing the works where the call recurred, or their own words asking for it); '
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
              made: {
                type: 'object',
                properties: { clips: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' } }, file: { type: 'string' }, ai_made: { type: 'boolean' }, principle: { type: 'string' } },
                required: ['clips', 'ai_made'],
                additionalProperties: false,
              },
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
              works: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' } }, asked: { type: 'string', maxLength: 2000 },
              precedents: { type: 'array', maxItems: 50, items: { type: 'string' } }, why: { type: 'string' },
            },
            required: ['precedent', 'level', 'why'],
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
      + 'measurement { unit, series, about }; decision { type: "taste" | "logistics", question, options: [{ id, label, media: [n] }], recommend, answer: "pick" | "yes-no" | "text", evidence: [post ids], permission?: "share.speech" }; '
      + 'To ask for Spoken Words (share.speech only, never share.private), post kind "decision" with detail { type: "logistics", permission: "share.speech", question }; the owner sees one short card with This Film, All Films, Not Now. '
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
    description: 'Create the project if it is new, add a folder of footage, stills or sound, and start the background jobs: probe, proxies, loudness, motion, sound events, speech (only where speech is heard), Vision and moments. Progress, and what failed with why: read cut0://project/<id>. With retry_failed instead of a folder, queue the project\'s failed jobs again; no finished job is run again. With layer instead of a folder, queue a non-destructive single-layer re-run (vision, sound, speech, motion, loudness, faces, faces-reid, vlm, segment, meta, music, prints, follow, moments) preserving all prior runs for comparison.',
    inputSchema: { type: 'object', properties: { project: { type: 'string' }, folder: { type: 'string', description: 'absolute path of the folder' }, title: { type: 'string' }, reference: { type: 'boolean', description: 'true for reference material, not the project\'s own footage' }, skip: { type: 'array', items: { type: 'string' }, description: 'what to leave out: names of folders or files, or paths inside the folder; # in the name of a file is any number, e.g. frame_#.png' }, derived: { type: 'boolean', description: 'true to ingest frames, thumbnails and editors\' render and proxy folders too (left out by default)' }, retry_failed: { description: 'instead of a folder: true to try again the failed jobs whose cause is put right, or that cut0 now handles; "all" for every failed job; or one cause, as ingest.failures of cut0://project/<id> gives it', type: ['boolean', 'string'], enum: [true, 'all', ...WHYS] }, layer: { type: 'string', enum: ['vision', 'sound', 'speech', 'motion', 'loudness', 'faces', 'faces-reid', 'vlm', 'segment', 'meta', 'music', 'prints', 'shots', 'marks', 'follow', 'moments'], description: 're-run one analysis layer non-destructively while keeping all previous runs; follow: what moves and who comes and goes, ten times a second, for clips from before it was there; moments: a model on this Mac says what turns in each clip, before, turn and after, from four pictures a second with the words (cut0://turns)' }, stop: { type: 'boolean', description: 'true, with layer moments: end that look, what was seen stays; or end Describe Clips, where the owner let this chat start it' }, assets: { type: 'array', minItems: 1, maxItems: 2000, items: { type: 'string' }, description: 'optional subset of asset ids to re-analyse for layer' }, except: { type: ['array', 'string'], maxItems: 2000, items: { type: 'string' }, description: 'with layer moments: ids of clips it leaves out, or "watched" for those an agent watched (cut0://turns with by=agent)' }, in_order: { type: 'boolean', description: 'with layer moments and assets: true to look at them in the order you give, and not at those with a laugh first' }, downstream: { type: 'boolean', description: 'when true with layer, also re-run downstream segment jobs' }, pass: { type: 'string', enum: ['clip', 'moment'], description: 'with layer vlm, asked of a model on this Mac: clip describes the whole clip; moment says who does what in each stretch in which something was measured' } }, required: ['project'], additionalProperties: false },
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
  TASTE_TOOL,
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
      + 'Fast batch mode: pass verdicts ([{text, words_kind: verbatim | paraphrase, verdict: yes | lock | no | unsure | note | rule | correction | reversal, t?, clip?, in?, out?, version?, scope?: work | part | kind | item, part?, kind_of?, topics?, said_at?, class?}]) with project (and optional default version) to relay several owner chat verdicts in one call. '
      + 'Where they name a time in the film ("3:12 too long") or a stretch ("0:20 to 0:27"), give it as t, one verdict for each: cut0 finds the shots and answers say_back; tell them in your own words what is kept and noted, by the time and what is seen there, never by a shot\'s number. A yes keeps a shot, wherever it goes; lock is for "don\'t touch it": that stretch stays whole, as it is. '
      + 'What they answer to a single clip you showed them is {verdict: yes | no | unsure, clip, in, out, text: their words, with the reason they gave}, also before there is any cut, and one for each where they answer several at once: a yes is kept for the film, a no left out of it, unsure asked again. '
      + 'Pass on what they like as much as what they turn down, at its time. Where they name another film of theirs ("start it like The harbour"), give {film: its title, verdict: yes, text, topics}: cut0 finds the place there, tells you what made it work and keeps it for all their films. Words of a place that has an id take place instead of t. '
      + 'When cut0 gave you a question to ask them, their answer is {verdict: rule | no, suggestion: its id, text: what they said}, or of a place they like {place, for: all_films | this_film, text}. '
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
              text: { type: 'string', description: 'what they said or wrote, letter for letter, slips and all. Where you have to put it into words yourself, words_kind says so' },
              t: { type: 'string', maxLength: 40, description: 'the time they named on the clock of the film they were sent, as they said it: "3:12", or a stretch: "0:20 to 0:27". cut0 finds the shot in version, or in the film sent last, and answers which it is.' },
              clip: { type: 'string', maxLength: 17, description: 'with in and out, the clip whose seconds they answered to (yes, no, unsure) or said something else of (note); alone, the clip in which somebody asks that it stays out (asks_to_stay_out), when the person said whether it may be used: verdict yes, or no when it stays out.' },
              in: { type: ['number', 'string'], description: 'with clip: where the moment they mean begins, in seconds of the clip, as you showed it' },
              out: { type: ['number', 'string'], description: 'and where it ends' },
              verdict: { type: 'string', enum: ['yes', 'lock', 'no', 'unsure', 'note', 'rule', 'correction', 'reversal'] },
              lets_go: { type: 'string', enum: ['sound', 'all'], description: 'with a reversal at t of a stretch they said not to touch: "sound" where they want it to sound otherwise there and the pictures as they are; left out, it is taken from their words.' },
              place: { type: 'string', maxLength: 20, description: 'in place of version and t: the id of a place they liked or turned down, of words of theirs on it, or of what they keep for all their films' },
              film: { type: 'string', maxLength: 200, description: 'another film of theirs that they name, by its title, when they want something as it was there. With verdict yes. Which place of it: in topics ("opening", "transition", "ending"), or as t by the clock of that film.' },
              for: { type: 'string', enum: ['all_films', 'this_film'], description: 'how far a place they like goes, as they said it: in all their films, or in this one alone. With place, it is their answer to what cut0 told you to ask them, and needs no verdict.' },
              suggestion: { type: 'string', maxLength: 200, description: 'the id of the rule cut0 told you to ask them about, once they answered: verdict rule with their yes or how far it holds ("every film") as text, or no with theirs. Nothing else goes with it. Never without asking them.' },
              version: { type: 'string' },
              scene: { type: 'string' },
              part: { type: 'string' },
              scope: { type: 'string', enum: ['work', 'part', 'kind', 'item', 'rule'] },
              kind_of: { type: 'string' },
              topics: { type: 'array', items: { type: 'string' } },
              context: { type: 'string' },
              said_at: { type: 'string' },
              chat_time: { type: 'string' },
              words_kind: { type: 'string', enum: ['verbatim', 'paraphrase'], description: 'with text, always: verbatim where it is what they said or wrote, letter for letter; paraphrase where you put it into words, in whole or in part. Only verbatim is told as what they said. The same words sent again as paraphrase put an earlier verbatim right' },
              class: { type: 'string', enum: ['D', 'P'] },
              supersedes: { type: 'array', items: { type: 'string' } },
              origin: { type: 'string' },
              source: {
                type: 'array',
                items: { type: 'object', properties: { file: { type: 'string' }, quote: { type: 'string' } }, required: ['file', 'quote'], additionalProperties: false },
              },
            },
            required: ['text', 'words_kind'],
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
export const TOOL_SCHEMAS = Object.fromEntries(FULL_TOOLS.map((t) => [t.name, t.inputSchema]));
