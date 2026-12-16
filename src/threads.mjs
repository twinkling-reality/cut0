// Threads: what runs across scenes (the music, a look, one person's arc, the pacing: whatever the
// owner or an agent names at run time; cut0 keeps no list of kinds). A thread has a name, a
// purpose and the scenes it spans, each with one line of what the thread does there; a span on a
// scene covers the scenes inside it. Spans name scenes, not film times, so a pick or an edit in
// Final Cut moves a thread with its scenes; a span on a scene a change ended reads as the scenes
// its material went to.
//
// The owner makes and changes any thread (owner op thread); an agent makes threads in the threads
// list of propose and changes only those its lane made. Each is an event of kind thread; the one
// that makes a thread gives it its id, th<event>.
//
//   {"op": "thread", "project", "action": "add", "name", "purpose"?, "kind"?: "song" | "clip sound" | "voice" | "look", "spans"?: [{"scene", "line"?}], "class"?}
//   {"op": "thread", "project", "action": "rename", "thread", "name"}
//   {"op": "thread", "project", "action": "purpose", "thread", "purpose"}
//   {"op": "thread", "project", "action": "kind", "thread", "kind": "song" | "clip sound" | "voice" | "look" | null}
//   {"op": "thread", "project", "action": "span", "thread", "spans": [{"scene", "line"?}]}
//   {"op": "thread", "project", "action": "unspan", "thread", "scenes": [...]}
//   {"op": "thread", "project", "action": "end", "thread"}
import { Refusal, checkProjectId, isStr, singleLine, unknownFields } from './refusal.mjs';
import { OWNER, requestMeta } from './store.mjs';
import { FILM, NAME_MAX, THREAD_ID, THREAD_KINDS, THREAD_ACTIONS } from './scenes.mjs';

export const LINE_MAX = 300;
export const MAX_SPANS = 500;
const fail = (field, fix, status = 422) => { throw new Refusal({ field, fix }, status); };

// A thread change as its event: { ref, class, payload }. who: the owner, or an agent's lane.
export function threadChange(store, who, project, input) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('thread', 'a thread is an object: {"action": "add", "name", "purpose", "spans": [{"scene", "line"}]}.');
  if (who !== OWNER) {
    const bad = unknownFields(input, ['action', 'name', 'purpose', 'kind', 'spans', 'thread', 'scenes', 'class'], { what: 'a thread change' });
    if (bad.length) throw new Refusal(bad);
  }
  const { action } = input;
  if (!THREAD_ACTIONS.includes(action)) fail('action', `action is one of ${THREAD_ACTIONS.join(', ')}.`);
  const cls = input.class === undefined || input.class === null ? 'D' : input.class;
  if (cls !== 'D' && cls !== 'P') fail('class', 'class is "D", or "P" for words that stay with the owner.');
  const text = (field, v, max, { required = false } = {}) => {
    if (v === undefined || v === null) return required ? fail(field, `add ${field}.`) : undefined;
    if (!isStr(v) || v.length > max) fail(field, `${field} is text of up to ${max} characters.`);
    const out = singleLine(v, max);
    if (required && !out) fail(field, `add ${field}.`);
    return out;
  };
  // A live scene of the film, by id or key (a span on the whole film is the film).
  const sceneOf = (field, v) => {
    const s = store.sceneFor(project, v, field);
    if (!s?.id) fail(field, `no scene named ${JSON.stringify(v)} in project ${project}: read the story for its scenes.`, 404);
    return s.id;
  };
  const spansOf = (field, list) => {
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_SPANS) fail(field, `${field} lists 1 to ${MAX_SPANS} spans: {"scene", "line"}.`);
    const out = list.map((x, i) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) fail(`${field}[${i}]`, 'a span is {"scene": an id or key, "line": what the thread does there}.');
      if (who !== OWNER) {
        const bad = unknownFields(x, ['scene', 'line'], { prefix: `${field}[${i}]`, what: 'a thread span' });
        if (bad.length) throw new Refusal(bad);
      }
      const line = text(`${field}[${i}].line`, x.line, LINE_MAX);
      return { scene: sceneOf(`${field}[${i}].scene`, x.scene), ...(line ? { line } : {}) };
    });
    if (new Set(out.map((x) => x.scene)).size !== out.length) fail(field, 'a scene is spanned twice.');
    return out;
  };
  const kindOf = (v, { required = false } = {}) => {
    if (v === undefined) return required ? fail('kind', `kind is one of ${THREAD_KINDS.join(', ')}, or null to clear.`) : undefined;
    if (v === null) return null;
    if (!isStr(v) || !THREAD_KINDS.includes(v)) fail('kind', `kind is one of ${THREAD_KINDS.join(', ')}, or null.`);
    return v;
  };
  if (action === 'add') {
    const name = text('name', input.name, NAME_MAX, { required: true });
    const purpose = text('purpose', input.purpose, LINE_MAX);
    const kind = kindOf(input.kind);
    const spans = input.spans === undefined ? [] : spansOf('spans', input.spans);
    return { ref: (id) => `th${id}`, class: cls, payload: { action, name, ...(purpose ? { purpose } : {}), ...(kind ? { kind } : {}), spans } };
  }
  if (!isStr(input.thread) || !THREAD_ID.test(input.thread)) fail('thread', 'thread is a thread\'s id ("th12"): read the story for its threads.');
  const t = store.getThread(input.thread);
  if (!t || t.project !== project) fail('thread', `no thread ${input.thread} in project ${project}.`, 404);
  if (who !== OWNER && t.author !== who.actor) fail('thread', `${t.id} is ${t.author === OWNER.actor ? 'the owner\'s' : `${t.author}'s`}: a lane changes only the threads it made.`, 403);
  if (t.status !== 'live') fail('thread', `${t.id} was ended.`, 409);
  const payload = { action, thread: t.id };
  if (action === 'rename') payload.name = text('name', input.name, NAME_MAX, { required: true });
  if (action === 'purpose') payload.purpose = text('purpose', input.purpose, LINE_MAX, { required: true });
  if (action === 'kind') payload.kind = kindOf(input.kind, { required: true });
  if (action === 'span') payload.spans = spansOf('spans', input.spans);
  if (action === 'unspan') {
    if (!Array.isArray(input.scenes) || !input.scenes.length || input.scenes.length > MAX_SPANS) fail('scenes', `scenes lists 1 to ${MAX_SPANS} scenes the thread spans.`);
    payload.scenes = input.scenes.map((x, i) => {
      const id = isStr(x) && t.spans.some((sp) => sp.scene === x) ? x : sceneOf(`scenes[${i}]`, x);
      if (!t.spans.some((sp) => sp.scene === id)) fail(`scenes[${i}]`, `${t.id} does not span ${id}: it spans ${t.spans.map((sp) => sp.scene).join(', ') || 'no scene'}.`);
      return id;
    });
  }
  return { ref: t.id, class: t.class === 'P' ? 'P' : cls, payload };
}

// Registers the owner op thread.
export function createThreads({ store }) {
  store.ownerOp('thread', (input, request) => {
    const { project, ...rest } = input ?? {};
    const t = threadChange(store, OWNER, project, rest);
    const signed = JSON.stringify(t.payload);
    const at = store.head().hash;
    // Worked out again when written, if the log moved since: a change the film or the thread
    // moved past is refused.
    const check = () => {
      if (store.head().hash === at) return;
      let again;
      try { again = threadChange(store, OWNER, project, rest); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        throw new Refusal({ field: 'thread', fix: `the film changed since this change was asked for: ${e.problems[0]?.fix ?? e.message} Ask for it again.` }, 409);
      }
      if (JSON.stringify(again.payload) !== signed) throw new Refusal({ field: 'thread', fix: 'the film changed since this change was asked for: ask for it again.' }, 409);
    };
    return { kind: 'thread', project, ref_prefix: typeof t.ref === 'function' ? 'th' : undefined, ref: typeof t.ref === 'function' ? null : t.ref, about: null, class: t.class, payload: { ...t.payload, request: requestMeta(request) }, check };
  });
}
