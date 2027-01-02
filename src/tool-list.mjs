// The tool list as a chat is given it. Every chat pays for it at every start, before an agent has done
// anything, so it says what each tool is for and the names an agent needs to call it, and no more. The
// whole text and the exact shape of every field live in tool-schemas.mjs (FULL_TOOLS) and are read
// when they are needed: cut0://ask/<tool>, and cut0://ask/<tool>/<field> for one field; a refusal names
// that address. Nothing is accepted or refused by this list: the door checks what it is sent.
//
// what: the tool in a line or two. fields: what a field is, only where its name does not say it.
// {a*, b}: an object with a and b, a needed.
import { nearestField } from './refusal.mjs';
import { STORIES_SHORT } from './door-tools/stories.mjs';

const SCENE = 'a scene id ("sc12") or key';
const ASKS = 'owner ask ids ("k12") this answers';
const SAY = {
  find: {
    what: 'Ask a film for anything in one plain sentence, in phrasings: ["quiet moments by the water with two people, not used yet"], or said a few ways. Each shot comes with its seconds and why, the best first, with how the sentence was read, how much was looked through, and the owner\'s rules and decisions beside them; or list one type.',
    fields: {
      text: 'a name you know: every word must appear; "#358" is the clip with that number', phrasings: 'a sentence with all of it: what is seen, said and heard, who, where, when, how it moves and feels', pieces: 'or taken apart, as asked.pieces gives it back', album: 'is all of an album here: {names: its file names}, or {count, folder}', scene: `${SCENE}: brings its standing rules too`, topics: 'names from cut0://vocabulary', in: 'with asset: seconds', name: 'observations: start of the name, e.g. "speech"',
    },
  },
  read_many: { what: 'Read up to 50 cut0:// addresses in one call.', fields: {} },
  propose_many: {
    what: 'Add up to 50 claims, clip labels or bundles at once. A wrong claim or label comes back in left_out with its reason, the rest is written. An item is a claim {subject*, predicate*, value*, confidence}, a label {asset*, from_s*, to_s*, kind*, label*}, or a bundle of propose\'s lists.',
    fields: { scene: SCENE, topics: '' },
  },
  frame_lookup: {
    what: 'Which clip, source time and place in the film a screenshot, a photo of the screen or one frame shows, with how sure it is. The picture stays on this Mac.',
    fields: { image: 'a data URL, {data: base64}, {asset, t} or {path, t}', film: 'the sequence it came from', include_self: '' },
  },
  propose: {
    what: 'Add what you made or concluded; the owner decides. Give any of the lists, all land together or none does. The ones you need most are spelled out, with * after what is needed; for another, read cut0://ask/propose/<list> first. A range is {asset: id or "#358", in, out} in seconds, or its address. Nothing you add overwrites anything; only the owner records rules, picks and lifts them.',
    fields: {
      model: 'the model you run on', premise: 'the film in one sentence', story_plan: 'story & songs plan: {premise*, parts?, songs?}', stories: STORIES_SHORT, answers_asks: ASKS, scene: `${SCENE}: its standing rules come back`, topics: 'names from cut0://vocabulary',
      branches: 'versions of a part: {scene*, label*, ranges* [range, ...] in order, parent: the version it comes from, rationale*: why it is so, direction: 1 to 8 words, song, option: {decision, option}}',
      decisions: 'questions for the owner: {choice*: a key, question*, options* [{id*, label*, branch, note, recommended, media}] 2 or more, scene, context}',
      claims: '{subject*, predicate*, value*, confidence, basis, how, evidence}. subject: "project", an asset or range address, or {asset, in, out}; predicate: dotted words; confidence 0 to 1; basis: measured | judged; evidence: ids',
      steps: 'what you did: {do*, why*, check*: how to see it worked, branch, decision}',
      range_facts: 'labels on footage: {kind*, label, asset, from_s, to_s, note}',
      check_proposals: 'suggest a rule to the owner: {measure*, quote, said, acts, why}, with the numbers of the measure; it rests on quote or on acts',
      version_states: 'how far a version of yours is, or why it is there', scenes: 'a change to the film\'s parts, for the owner to accept', threads: 'what runs across parts', prior_routes: 'an earlier whole film', withdraw: 'a question of yours nobody needs to answer any more: {question*: its id, why*}',
      concepts: 'editing ideas', links: 'from footage to a concept', guides: 'how a technique is done', actions: 'a log of what was done',
      setups: '', payoffs: '', facts: 'what a platform asks for', fact_checks: '', lifts: 'ask for a rule to reach further', conflicts: 'rules that clash', references: '',
    },
  },
  brief: {
    what: 'Read before you change anything: the owner\'s rules for a part and its topics, the shots to keep and parts locked, open decisions and questions, and the versions with the owner\'s verdicts. Without scene: for the whole film.',
    fields: { scene: SCENE, topics: 'names from cut0://vocabulary' },
  },
  board_post: {
    what: 'Post one thing to the board for the owner; give them the url it returns. made says how it was made: {how*: script | blender | editor-by-hand | render | measured | written | unknown, basis*: measured | judged}, and for a preview or comparison also rough, silent and unseen. What detail holds depends on the kind: cut0://ask/board_post.',
    fields: {
      media: '{path, preview, label}: path absolute, in a folder cut0 serves, or preview an id', where: '{section*, film_t, film_t_end}', key: 'the same on a retry, so it posts once', supersedes: 'your earlier post', model: '', answers_asks: ASKS, scene: SCENE, topics: '',
    },
  },
  board_inbox: { what: 'What the owner said since you last asked: answers, comments, verdicts and rules, word for word, and any version of yours that loses a shot they keep. Pass next back as after.', fields: {} },
  lane_checkpoint: { what: 'Save where you are, so that a fresh session goes on from it.', fields: { cursor: 'next of your last board_inbox', scene: 'the part you work on, or null' } },
  lane_resume: { what: 'Call first in a session: who you are here, where you were, what the owner said since and the questions that wait for you.', fields: { project: 'which film, where you work on several', model: 'the model you run on' } },
  ingest: {
    what: 'Add a folder of footage, stills or sound to a project (made if new) and start measuring it. Or, in place of folder: retry_failed, or layer to measure one thing again. Progress: cut0://project/<id>.',
    fields: { folder: 'absolute path', reference: 'true: not the project\'s own footage', skip: 'names in the folder to leave out', derived: 'true: renders and proxies too', retry_failed: 'true, "all" or one cause', layer: '', assets: 'with layer: only these', downstream: '' },
  },
  export_fcpxml: {
    what: 'For the editor: write a file for Final Cut Pro; the owner opens it from the board (for a movie to watch: deliver). Give version ("b12") to write what it plays, or ranges in order ({asset*, in*, out*, audioStart, audioDuration}, an address, or a claim or observation id), or cut_list for several lanes, or base to write over the owner\'s own timeline: alone it lists the items, with ranges it makes it play them, with base_version and edits it changes items. Read cut0://ask/export_fcpxml before the last two.',
    fields: { rate: 'e.g. "30000/1001"; else the version\'s own, or the film\'s', version: 'the version it is the file of', answers_notes: 'owner note ids', dry_run: 'true: check, write nothing', base: 'a base id ("b3"), or true for the newest', base_version: 'from the listing', labels: '', cut_list: '{spine*: [...], connected, markers}', edits: '' },
  },
  deliver: {
    what: 'For watching: the film as one movie file, its parts joined in order at one loudness and checked at every join. make asks for it; status says how it stands, and when it waits, which part is missing, out of date or held: export that one again and ask once more.',
    fields: { action: '' },
  },
  show_footage: {
    what: 'Show the person footage in this chat (clips, what changed in a version, or an answer to a question), each clip playing with its sound, its times and your reason. Use it every time you would make a contact sheet, a grid of frames or a screenshot.',
    fields: { clips: 'in order: {asset*, in*, out*: seconds, why*: a line the person reads, name}', version: 'what changed in a version ("b12")', question: 'what to look for, in the person\'s words' },
  },
  look_at_frames: {
    what: 'Small still pictures of a range of one clip for your own eyes, where the owner allows it; each is counted. To show footage to the person, call show_footage instead.',
    fields: { in: 'seconds', out: 'seconds', count: 'how many, 6 by default', every: 'or one every this many seconds', sheet: 'true: all on one picture, each with its second' },
  },
  preview: {
    what: 'Make a short clip for a board_post: range (of), change (before, after, or step), pair (left, right) or grid (cells, 2 to 4). Each is an address, {asset*, in*, out*}, {branch*, in, out} or {decision*, option*}; at most 60 s, 30 s a side. You get its id and what it does not show, never the clip. With id alone: its status.',
    fields: { step: 'a step id', sound: 'whose sound plays', loop: 'repeats cleanly, 3 to 10 s', fade: '', labels: 'a name a side', id: '', of: '', before: '', after: '', left: '', right: '', cells: '' },
  },
  lay_shots: {
    what: 'The first cut from a story in words, one line for each shot: "a34d43c28a0a42d1a, 3-9 | why". cut0 works out the frames. With a shell, use cut0 kit lay instead. What a line can say: cut0://ask/lay_shots.',
    fields: { story: '', lists: 'as it gave them, to change what the story names', cut_list: 'true: also as export_fcpxml takes it' },
  },
  taste: {
    what: 'Ask before you make an opening, a title, a change from one part to the next, an ending, a scene of your own or a whole cut: what this person liked that it can be built like, with what makes it work, and what they turned down that it comes near, with their reason.',
    fields: { idea: 'what you are about to make, in one sentence', where: 'else told by your sentence', film: 'another film they named as the measure, by its title' },
  },
  look_at_happenings: {
    what: 'New footage: look once, write a line a clip, and every search finds by what happens. Without form: the next happenings nobody looked at, and how to fill in the form. With form: writes it down. With a shell, use cut0 kit look instead: it makes sheets.',
    fields: { form: 'the lines', most: '', from: '', to: '', looking: '', again: 'happenings by name' },
  },
  listen: {
    what: 'Measure the sound of a public video page as it plays on this Mac: when music enters, how it rises, how far under the voices it sits. Give url, start_s, seconds and label; it runs once the owner says yes. Call again with id for the numbers.',
    fields: { url: '', start_s: '', label: 'a few words', id: '' },
  },
  film_parts: {
    what: 'Say which Final Cut projects are versions of which part of the film, in order. parts sets them all: {name*, current*: a sequence or null, versions, role, line}. patch changes some: {op*: upsert_part | add_version | set_current | reorder_parts, ...}. Refused once the owner has arranged the parts. Read cut0://ask/film_parts first.',
    fields: { premise: '', replace: 'true: in place of an earlier grouping by agents', parts: '', patch: '', prior_routes: '' },
  },
  relay: {
    what: 'For the lead only: record the owner\'s words from chat, word for word; words_kind says whether text is theirs (verbatim) or yours (paraphrase). With post: the answer to it (text*, chat_time, option or yes). With precedent: a rule, pick or no, with exactly the scope they gave. Else: their words on a project. For the rest, and what each holds, read cut0://ask/relay.',
    fields: { text: 'the owner\'s words', story: '{choose} or {story, change}: what they said of the ways to tell the film', about: '', model: '', precedent: '{kind*, scope: item | kind | rule, text*, words_kind: verbatim | paraphrase, ...}', practice: '', identity: '', outlet: '', placement: '', override: '', arc: '', series: '', reference: '' },
  },
};

const typeOf = (s) => {
  if (s.type) return s.type;
  if (s.anyOf) { const all = [...new Set(s.anyOf.flatMap((x) => x.type ?? []))]; return all.length === 1 ? all[0] : all.length ? all : undefined; }
  return undefined;
};
const isDeep = (s) => !!(s && (s.properties || s.items?.properties || s.items?.anyOf || s.anyOf));
function shortField(schema, say) {
  const type = typeOf(schema);
  const words = say ?? (isDeep(schema) ? '' : schema.description ?? '');
  const item = schema.items ? typeOf(schema.items) : null;
  return { ...(type ? { type } : {}), ...(schema.enum ? { enum: schema.enum } : {}), ...(schema.items ? { items: item ? { type: item } : {} } : {}), ...(words ? { description: words } : {}) };
}
export function shortTool(t) {
  const say = SAY[t.name];
  if (!say) return t;
  const { description: _d, inputSchema, ...rest } = t;
  const properties = Object.fromEntries(Object.entries(inputSchema.properties ?? {}).map(([k, v]) => [k, shortField(v, say.fields[k])]));
  return { ...rest, description: say.what, inputSchema: { type: 'object', properties, ...(inputSchema.required?.length ? { required: inputSchema.required } : {}), additionalProperties: false } };
}

// ---------- a tool that is none ----------

const CALLED = {
  search: ['find'], grep: ['find'], query: ['find'], lookup: ['find'], get: ['read'], fetch: ['read'], open: ['read'], readresource: ['read'], import: ['ingest'], upload: ['ingest'], addfootage: ['ingest'],
  save: ['propose'], write: ['propose'], create: ['propose'], addbranch: ['propose'], render: ['preview'], play: ['preview'], export: ['export_fcpxml'], post: ['board_post'], send: ['board_post'], comment: ['board_post'],
  inbox: ['board_inbox'], notes: ['board_inbox'], watch: ['look_at_frames'], look: ['look_at_frames'], frames: ['look_at_frames'], stills: ['look_at_frames'], show: ['show_footage'], status: ['brief'], context: ['brief'], liked: ['taste'], loved: ['taste'], turned_down: ['taste'], refused: ['taste'], likes: ['taste'], preferences: ['taste'],
};
// What follows "no tool x." in a refusal: the tool most likely meant, and those this token may call.
export function whatTools(name, names) {
  const near = nearestField(String(name).slice(0, 60), names, CALLED);
  return `${near ? ` Did you mean ${near}?` : ''} Tools: ${names.join(', ')}.`;
}

// ---------- cut0://ask/<tool> and cut0://ask/<tool>/<field> ----------

export const askOf = (tool, field = null) => `cut0://ask/${tool}${field ? `/${field}` : ''}`;
// The address that says how a field of a tool is given, for a refusal: the field's own when it holds
// more than a word or a number.
export function askFor(t, problemField) {
  const top = /^([a-z_]+)/i.exec(String(problemField ?? ''))?.[1];
  const schema = top && Object.hasOwn(t.inputSchema.properties ?? {}, top) ? t.inputSchema.properties[top] : null;
  return askOf(t.name, schema && isDeep(schema) ? top : null);
}
// { uri, tool, how, fields } or { uri, tool, field, shape }. null when there is no such tool or field.
export function askTool(tools, name, field = null) {
  const t = tools.find((x) => x.name === name);
  if (!t) return null;
  const all = t.inputSchema.properties ?? {};
  if (field !== null) return Object.hasOwn(all, field) ? { uri: askOf(name, field), tool: name, field, needed: !!t.inputSchema.required?.includes(field), shape: all[field] } : null;
  const deep = Object.keys(all).filter((k) => isDeep(all[k]) && JSON.stringify(all[k]).length > 300);
  return {
    uri: askOf(name), tool: name, how: t.description, needed: t.inputSchema.required ?? [],
    fields: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, deep.includes(k) ? askOf(name, k) : v])),
  };
}

// ---------- every field a call got wrong ----------

// The unknown fields of a value by a tool's own schema, at any depth, named as a refusal names them
// (branches[1].lable). Only asked once the door has refused a call for one: so that the refusal names
// them all and one more call is enough.
export function strangers(schema, value, at = '', found = []) {
  if (!schema || value === null || typeof value !== 'object' || found.length >= 50) return found;
  if (Array.isArray(value)) { if (schema.items) value.forEach((v, i) => strangers(schema.items, v, `${at}[${i}]`, found)); return found; }
  const shapes = (schema.anyOf ?? [schema]).filter((s) => s.properties);
  const named = shapes.filter((s) => s.properties.op && [s.properties.op.const, ...(s.properties.op.enum ?? [])].includes(value.op));
  const of = named.length ? named : shapes;
  if (!of.length || of.some((s) => s.additionalProperties !== false)) return found;
  const props = Object.assign({}, ...of.map((s) => s.properties));
  for (const [k, v] of Object.entries(value)) {
    const field = at ? `${at}.${k}` : k;
    if (!Object.hasOwn(props, k)) found.push({ field, name: k, allowed: Object.keys(props) });
    else strangers(props[k], v, field, found);
  }
  return found;
}
