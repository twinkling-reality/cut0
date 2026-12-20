// Who works where. A lane is given a scene or a thread when its token is minted (scene or thread
// beside role and title) or when a run starts on one, and a later mint without either ends it; the
// daemon writes each as a scene_work event, so who works where is in the log. A lane with work
// reads the whole film, and the door refuses its writes anywhere else: in another project, a
// version, decision or step of a scene outside, a version answering a decision outside, a thread
// span or a scene change that reaches a scene outside. A scene's work is the scene and every scene
// inside it; a thread's, every scene it spans and the scenes inside them, so a lane never widens
// the thread it works on. A lane minted with a project and neither writes only in that project; a
// lane given no work writes anywhere. Several lanes may work one scene,
// and none holds it.
import { Refusal, isStr, DAEMON } from './refusal.mjs';
import { FILM, THREAD_ID } from './scenes.mjs';

// The work a mint or a run start names: { scene } or { thread }, checked against the project, or
// null when it names neither.
export function workFor(store, project, { scene, thread } = {}) {
  const given = (v) => v !== undefined && v !== null;
  if (!given(scene) && !given(thread)) return null;
  if (given(scene) && given(thread)) throw new Refusal({ field: 'thread', fix: 'a lane works on a scene or on a thread: give one of them.' });
  if (!isStr(project)) throw new Refusal({ field: 'project', fix: 'work on a scene or a thread is in one project: give project too.' });
  store.needProject(project);
  if (given(scene)) {
    const s = store.sceneFor(project, scene, 'scene');
    if (!s?.id) throw new Refusal({ field: 'scene', fix: `no scene named ${JSON.stringify(scene)} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
    if (s.id === FILM) throw new Refusal({ field: 'scene', fix: 'the whole film is no scene to work on: leave scene out to work anywhere.' });
    return { scene: s.id };
  }
  const t = isStr(thread) && THREAD_ID.test(thread) ? store.getThread(thread) : null;
  if (!t || t.project !== project) throw new Refusal({ field: 'thread', fix: `thread is a thread of project ${project} ("th12"): read cut0://story/${project} for its threads.` }, 404);
  if (t.status !== 'live') throw new Refusal({ field: 'thread', fix: `${t.id} was ended.` }, 409);
  return { thread: t.id };
}

// The daemon's note that a lane works there.
export const giveWork = (store, lane, project, work, { run = null, by = null } = {}) => store.noteWork(DAEMON, { lane, project, ...work, run, by });

// The scenes a scene or a thread covers now: the scene and every scene inside it, or every scene
// the thread spans and the scenes inside them. A scene a change ended counts as the scenes its
// material went to, so an owner's split narrows a lane's work and a merge widens it.
export function scenesOfWork(store, project, { scene, thread } = {}) {
  const scenes = new Set();
  const roots = store.liveSpans(project, scene ? [{ scene }] : store.getThread(thread)?.spans ?? []).map((sp) => sp.scene);
  for (const r of roots) for (const id of store.scenesUnder(project, r)) scenes.add(id);
  return scenes;
}

// A lane's work now, with the scenes it may write on: { project, scene, thread, scenes }, or null.
export function scopeOf(store, lane) {
  const w = typeof lane === 'string' ? store.workOf(lane) : null;
  // A lane's newest work, or none when its newest mint gave it none.
  if (!w || (!w.scene && !w.thread)) return null;
  return { project: w.project, scene: w.scene, thread: w.thread, scenes: scenesOfWork(store, w.project, w) };
}

// Where a lane may write: its scene or thread work (scopeOf), or, for a lane whose newest mint named
// a project and no scene or thread, that whole project ({ project, scenes: null }). A lane minted
// with no project writes anywhere (null). Reads are not narrowed.
export function writeScopeOf(store, lane) {
  const w = scopeOf(store, lane);
  if (w) return w;
  const j = typeof lane === 'string' ? store.workOfLane(lane) : null;
  return j?.source === 'mint' && isStr(j.project) ? { project: j.project, scene: null, thread: null, scenes: null } : null;
}

// The places a write of a lane with work lands, each checked against the work: { project, scene?,
// scenes?, field, what? }, project null for what is no project's; { asset, field } for media,
// which must be in the work's project; { unknown, field } for a place cut0 cannot tell, refused.
// The door works the places out (door.mjs landsOf) and calls this for every write.
export function checkPlaces(store, w, places) {
  const where = w.scene ? `${w.scene} and the scenes inside it` : w.thread ? `the scenes ${w.thread} spans` : `the whole of project ${w.project}`;
  if (!places.length) throw new Refusal({ field: 'arguments', fix: `cut0 cannot tell where this lands, so a lane with work may not write it: your work is ${where}, in project ${w.project}.` }, 403);
  for (const p of places) {
    const field = p.field ?? 'project';
    if (p.unknown) throw new Refusal({ field, fix: `${p.unknown}: a lane with work writes only where cut0 can tell it lands, ${where}.` }, 403);
    if (p.asset !== undefined) {
      if (!store.inProject(w.project, p.asset)) throw new Refusal({ field, fix: `${p.asset} is no media of project ${w.project}, where your work is.` }, 403);
      continue;
    }
    if (p.project === null) throw new Refusal({ field, fix: `${p.what ?? 'this'} is no project's: your work is in project ${w.project}, and a lane with work writes only there. Ask the lead.` }, 403);
    if (p.project !== w.project) throw new Refusal({ field, fix: `your work is in project ${w.project}: write there, or ask the lead for work in ${p.project}.` }, 403);
    const away = w.scenes ? [p.scene, ...(p.scenes ?? [])].find((x) => x && !w.scenes.has(x)) : null;
    if (away) throw new Refusal({ field, fix: `${away} is outside your work: you write on ${where}.` }, 403);
  }
}

// A record a lane writes, refused when it falls outside its work. list: the propose list it is in.
// Every scene it names or reaches counts: its own, the scene of a version or a decision it is for,
// the spans of a thread it makes or widens, and the scene a nest or an unnest puts scenes in.
export function checkScope(store, lane, project, list, item) {
  const w = scopeOf(store, lane);
  if (!w || w.project !== project || !item || typeof item !== 'object') return;
  const where = w.scene ? `${w.scene} and the scenes inside it` : `the scenes ${w.thread} spans`;
  const away = (field, id) => new Refusal({ field, fix: `${id} is outside your work: you write on ${where}. Read the whole film; propose outside it to the lead.` }, 403);
  const outside = (field, v) => {
    const s = store.sceneFor(project, v, field);
    if (s?.id && w.scenes.has(s.id)) return;
    throw s?.id ? away(field, s.id) : new Refusal({ field, fix: `your work is ${where}: name one of them, not a new scene.` }, 403);
  };
  // The scene of a version or a decision a record is for, when there is one.
  const sceneOf = (field, kind, id) => {
    const r = isStr(id) ? (kind === 'branch' ? store.getBranch(id) : store.getDecision(id)) : null;
    if (r && r.project === project && !w.scenes.has(r.scene)) throw away(field, r.scene);
  };
  if (list === 'decisions' || list === 'branches') {
    if (item.scene === undefined || item.scene === null) throw new Refusal({ field: 'scene', fix: `add scene: your work is ${where}.` }, 403);
    outside('scene', item.scene);
  }
  if (list === 'decisions') {
    sceneOf('branch', 'branch', item.branch);
    if (Array.isArray(item.options)) item.options.forEach((o, i) => sceneOf(`options[${i}].branch`, 'branch', o?.branch));
  }
  if (list === 'branches' && item.option && typeof item.option === 'object') sceneOf('option.decision', 'decision', item.option.decision);
  if (list === 'version_states') sceneOf('branch', 'branch', item.branch);
  if (list === 'withdraw') sceneOf('question', 'decision', item.question);
  if (list === 'steps') {
    sceneOf('branch', 'branch', item.branch);
    sceneOf('decision', 'decision', item.decision);
  }
  if (list === 'threads' && Array.isArray(item.spans)) item.spans.forEach((sp, i) => { if (sp && typeof sp === 'object') outside(`spans[${i}].scene`, sp.scene); });
  if (list === 'prior_routes' && Array.isArray(item.pieces)) {
    item.pieces.forEach((pc, i) => {
      if (pc && typeof pc === 'object' && pc.replaced_by !== undefined && pc.replaced_by !== null) outside(`pieces[${i}].replaced_by`, pc.replaced_by);
    });
  }
  if (list === 'scenes') {
    for (const k of ['scene', 'parent', 'after']) if (isStr(item[k]) && item[k] !== 'start') outside(k, item[k]);
    for (const k of ['scenes', 'children']) if (Array.isArray(item[k])) item[k].forEach((v, i) => outside(`${k}[${i}]`, v));
    if (item.action === 'add' && (item.parent === undefined || item.parent === null)) outside('parent', FILM);
    // A nest makes a scene in the scenes' parent; an unnest moves the scene's scenes into its parent.
    const first = item.action === 'nest' && Array.isArray(item.scenes) ? item.scenes[0] : item.action === 'unnest' ? item.scene : null;
    if (first !== null && first !== undefined) {
      const s = store.sceneFor(project, first, 'scene');
      const parent = s?.id ? store.sceneRow(project, s.id)?.parent : null;
      if (parent && !w.scenes.has(parent)) throw away(item.action === 'nest' ? 'scenes' : 'scene', parent);
    }
  }
}
