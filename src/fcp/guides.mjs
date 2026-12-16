// "Show me how" as a guide record: the Final Cut Pro steps from one version of a timeline to the
// next, stored as a guide of the project (graph.mjs) linked to both versions, written by the
// daemon. Steps link to the concepts cut0 has; steps the owner has done unaided before fade to a
// hint when the guide is read (graph.mjs fadeOf, from levels.mjs skills).
//
// A runner version is an export (x<n>): its base is the newest export of the project made before
// it by another run, or an empty project when there is none. The files are read in this process,
// checked against the sha256 recorded when cut0 wrote them, and only steps leave: media are named
// by their cut0 asset id, never by path or file name. The steps are worked out on a thread of their
// own (guide-worker.mjs), so the daemon goes on answering while they are made.

import fs from 'node:fs';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { DAEMON } from '../store.mjs';
import { Refusal, checkProjectId } from '../refusal.mjs';
import { APP } from './steps.mjs';

const MAX_SUBGOALS = 30;
const MAX_STEPS = 60;
const MAX_PAGES = 10;
const MAX_PITFALLS = 20;
const VERSION = /^x\d{1,12}$/;
// The longest the steps of a version may take to work out, waiting for a thread included: past it,
// the version has no guide.
export const GUIDE_MS = 10000;
const WORKER = new URL('./guide-worker.mjs', import.meta.url);
// At most MOST_GUIDING threads work out steps at once, each with at most GUIDE_HEAP_MB of heap;
// MOST_WAITING more wait their turn in order, and past those a guide is not made.
export const MOST_GUIDING = 2;
export const MOST_WAITING = 16;
export const GUIDE_HEAP_MB = 256;
let working = 0;
const waiting = [];
const next = () => { working--; waiting.shift()?.(); };

// At most 30 subgoals of at most 60 steps each (the guide record's limits): neighbouring edits
// share a subgoal when there are more, in order.
// The steps left out: how many, and the times of those that say which connected items share time.
const SHARES = /share time in lane|shares time with/;
function packed(subgoals) {
  const size = Math.ceil(subgoals.length / MAX_SUBGOALS);
  const out = [];
  const left = { n: 0, shares: [] };
  for (let i = 0; i < subgoals.length; i += size) {
    const group = subgoals.slice(i, i + size);
    const steps = group.flatMap((sg) => sg.steps);
    const cut = steps.slice(MAX_STEPS);
    left.n += cut.length;
    left.shares.push(...cut.filter((st) => SHARES.test(st.check ?? '')).map((st) => st.at));
    out.push({
      label: (group.length === 1 ? group[0].label : `${group[0].label}, then ${group.length - 1} more edit${group.length === 2 ? '' : 's'}`).slice(0, 300),
      why_source: [...new Set(group.flatMap((sg) => sg.why_source))].slice(0, MAX_PAGES),
      steps: steps.slice(0, MAX_STEPS),
    });
  }
  return { subgoals: out, left };
}

// The pitfalls: the steps left out first, so that line is always kept, then what cut0 could not
// turn into steps.
function pitfallsOf(unsupported, left, evidence) {
  const at = [...new Set(left.shares)];
  const shares = at.length ? ` ${left.shares.length} of them ${left.shares.length === 1 ? 'says' : 'say'} which connected items share time, at ${at.slice(0, 5).join(', ')}${at.length > 5 ? ' and later' : ''}: look at where Final Cut Pro puts them there.` : '';
  const head = left.n ? [`${left.n} step${left.n === 1 ? ' is' : 's are'} left out: a subgoal holds at most ${MAX_STEPS} steps.${shares}`] : [];
  const lines = unsupported.map((u) => (u.at ? `At ${u.at}: ${u.text}` : u.text));
  const room = MAX_PITFALLS - head.length;
  const kept = lines.length > room ? [...lines.slice(0, room - 1), `${lines.length - room + 1} more changes cut0 could not turn into steps.`] : lines;
  return [...head, ...kept].map((text) => ({ text: text.slice(0, 1000), evidence }));
}

// Why a guide is worth following, then notes: what holds for every time and lane in it, which
// take no place from the pitfalls.
const whyOf = (notes = []) => ['To make the change yourself, in Final Cut Pro\'s own commands, and see which techniques it uses.', ...notes].join(' ');

// A guide whose every change is one cut0 cannot turn into steps still says what to do.
const NOTHING = Object.freeze({ label: 'Nothing cut0 can turn into steps', steps: [{ do: 'Compare the two versions by eye: the pitfalls list each change cut0 could not turn into steps.', why: 'cut0 could not turn these changes into steps', check: 'your timeline matches the new version', who: 'owner' }] });

// The text of an export, as cut0 wrote it.
function exportText(x) {
  let text;
  try { text = fs.readFileSync(x.file, 'utf8'); } catch { throw new Refusal({ field: 'version', fix: `the file of ${x.id} is gone; export the version again.` }, 410); }
  if (crypto.createHash('sha256').update(text).digest('hex') !== x.sha256) throw new Refusal({ field: 'version', fix: `the file of ${x.id} changed since cut0 wrote it; export the version again.` }, 409);
  return text;
}

// The steps between two versions, worked out on a thread of their own once one is free, which
// ends ms after they are asked for, or when signal aborts. heapMb: the most heap the thread has.
function howOf(input, { ms, signal, heapMb = GUIDE_HEAP_MB }) {
  return new Promise((resolve, reject) => {
    let w = null;
    let timer = null;
    let over = false;
    const end = (f, v) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', aborted);
      const i = waiting.indexOf(start);
      if (i >= 0) waiting.splice(i, 1);
      f(v);
      // its thread's place goes to the next guide waiting, once this one is settled
      if (w) {
        w.removeAllListeners();
        w.on('error', () => {});
        w.terminate();
        next();
      }
    };
    const aborted = () => end(reject, new Error('the daemon stopped before its steps were made'));
    function start() {
      working++;
      try {
        w = new Worker(WORKER, { workerData: input, resourceLimits: { maxOldGenerationSizeMb: heapMb } });
      } catch (e) {
        next();
        end(reject, e);
        return;
      }
      w.once('message', (how) => end(resolve, how));
      w.once('error', (e) => end(reject, e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new Error(`its steps took more than ${heapMb} MB to work out`) : e));
      w.once('exit', (code) => end(reject, new Error(`its steps stopped with code ${code}`)));
    }
    timer = setTimeout(() => end(reject, new Error(`its steps took longer than ${ms / 1000} s`)), ms);
    if (signal?.aborted) { aborted(); return; }
    signal?.addEventListener('abort', aborted);
    if (working < MOST_GUIDING) start();
    else if (waiting.length < MOST_WAITING) waiting.push(start);
    else end(reject, new Error(`${MOST_GUIDING} guides were being made and ${MOST_WAITING} more waited`));
  });
}

// The guide of a runner version, made once. made: the versions the same run exported, none of
// which is the base of another. Resolves to the guide id, or null when the version changes
// nothing; rejects when the steps take longer than ms, or signal aborts.
export async function guideForVersion(store, { project, version, run, made = [], ms = GUIDE_MS, signal = null, heapMb = GUIDE_HEAP_MB }) {
  const x = typeof version === 'string' && VERSION.test(version) ? store.getExport(version) : null;
  if (!x || x.project !== project) throw new Refusal({ field: 'version', fix: `version ${JSON.stringify(version)} is not an export of project ${project}.` }, 404);
  const known = store.guideIdTo({ project, author: DAEMON.actor, to: x.id });
  if (known) return known;
  const exports = store.listExports(project);
  const skip = new Set(made);
  const base = exports.slice(0, exports.findIndex((e) => e.id === x.id)).filter((e) => !skip.has(e.id)).at(-1) ?? null;
  const assets = new Map();
  for (const e of [x, base]) {
    for (const c of e?.clips ?? []) for (const p of store.assetPaths(c.asset, project)) assets.set(pathToFileURL(p.path).href, c.asset);
  }
  const evidence = base ? [x.id, base.id] : [x.id];
  const oldText = base ? exportText(base) : null;
  const newText = exportText(x);
  if (oldText !== null && oldText === newText) return null;
  const how = await howOf({
    oldText, newText, labels: [...assets], concepts: store.listConcepts().map((c) => c.id), evidence,
  }, { ms, signal, heapMb });
  // made while the steps were worked out
  const now = store.guideIdTo({ project, author: DAEMON.actor, to: x.id });
  if (now) return now;
  if (!how.subgoals.length && !how.unsupported.length) return null;
  const { subgoals, left } = packed(how.subgoals);
  const pitfalls = pitfallsOf(how.unsupported, left, evidence);
  const guide = {
    title: `Make ${x.name} in Final Cut Pro`,
    goal: base ? `Turn ${base.id} ("${base.name}") into ${x.id} ("${x.name}") by hand in Final Cut Pro, ${how.duration.from} long to ${how.duration.to}.`
      : `Build ${x.id} ("${x.name}") by hand in Final Cut Pro from an empty project, ${how.duration.to} long.`,
    why: whyOf(how.notes),
    subgoals: subgoals.length ? subgoals : [NOTHING],
    app: APP,
    ...(pitfalls.length ? { pitfalls } : {}),
    source_runs: [{ run, ...(base ? { from: base.id } : {}), to: x.id }],
    class: 'D',
  };
  return store.addGuide(DAEMON, project, guide).id;
}

// The guide of one project's changes between two library reads (steps.mjs finalCutStepsOfRead).
// sequence: the project's asset id; run: the read's run; from, to: the two backups' dates.
export function guideForRead(store, { project, sequence, run, from = null, to = null, how }) {
  if (!how || (!how.subgoals.length && !how.unsupported.length)) return null;
  const evidence = [sequence, run];
  const withEvidence = how.subgoals.map((sg) => ({ ...sg, steps: sg.steps.map((st) => ({ ...st, evidence })) }));
  const { subgoals, left } = packed(withEvidence);
  const pitfalls = pitfallsOf(how.unsupported, left, evidence);
  const span = from && to ? `the backup of ${from} to the backup of ${to}` : 'the read before to this one';
  return store.addGuide(DAEMON, project, {
    title: `Make the library's latest edits to ${sequence} in Final Cut Pro`,
    goal: `Make the changes to project ${sequence} from ${span} by hand in Final Cut Pro.`,
    why: whyOf(how.notes),
    subgoals: subgoals.length ? subgoals : [NOTHING],
    app: APP,
    ...(pitfalls.length ? { pitfalls } : {}),
    source_runs: [{ run, ...(from ? { from: String(from) } : {}), ...(to ? { to: String(to) } : {}) }],
    class: 'D',
  }).id;
}

// The owner's read: GET /api/board/guides?project=<id>[&version=x<n>]. again(project, version):
// makes again the guide of a version that has none, when it was not made; the read waits for it.
export function createGuideViews({ store, again = null }) {
  const list = (project, version) => store.listGuides({ project }).filter((gd) => version === null || gd.source_runs?.some((r) => r.to === version));
  return {
    route(p, q) {
      if (p !== '/api/board/guides') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      store.needProject(project);
      const version = q.get('version');
      if (version !== null && !VERSION.test(version)) throw new Refusal({ field: 'version', fix: 'version is an export id, e.g. "x12".' });
      const guides = list(project, version);
      if (guides.length || version === null || !again) return { project, ...(version ? { version } : {}), guides };
      return again(project, version).then(() => ({ project, version, guides: list(project, version) }));
    },
  };
}
