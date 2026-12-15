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
export const GUIDE_MS = 10000;
const WORKER = new URL('./guide-worker.mjs', import.meta.url);

// At most 30 subgoals of at most 60 steps each (the guide record's limits): neighbouring edits
// share a subgoal when there are more, in order.
function packed(subgoals) {
  const size = Math.ceil(subgoals.length / MAX_SUBGOALS);
  const out = [];
  let left = 0;
  for (let i = 0; i < subgoals.length; i += size) {
    const group = subgoals.slice(i, i + size);
    const steps = group.flatMap((sg) => sg.steps);
    left += Math.max(0, steps.length - MAX_STEPS);
    out.push({
      label: (group.length === 1 ? group[0].label : `${group[0].label}, then ${group.length - 1} more edit${group.length === 2 ? '' : 's'}`).slice(0, 300),
      why_source: [...new Set(group.flatMap((sg) => sg.why_source))].slice(0, MAX_PAGES),
      steps: steps.slice(0, MAX_STEPS),
    });
  }
  return { subgoals: out, left };
}

function pitfallsOf(unsupported, left, evidence) {
  const lines = unsupported.map((u) => (u.at ? `At ${u.at}: ${u.text}` : u.text));
  if (left) lines.push(`${left} step${left === 1 ? ' is' : 's are'} left out: a subgoal holds at most ${MAX_STEPS} steps.`);
  const kept = lines.length > MAX_PITFALLS ? [...lines.slice(0, MAX_PITFALLS - 1), `${lines.length - MAX_PITFALLS + 1} more changes cut0 could not turn into steps.`] : lines;
  return kept.map((text) => ({ text: text.slice(0, 1000), evidence }));
}

// The text of an export, as cut0 wrote it.
function exportText(x) {
  let text;
  try { text = fs.readFileSync(x.file, 'utf8'); } catch { throw new Refusal({ field: 'version', fix: `the file of ${x.id} is gone; export the version again.` }, 410); }
  if (crypto.createHash('sha256').update(text).digest('hex') !== x.sha256) throw new Refusal({ field: 'version', fix: `the file of ${x.id} changed since cut0 wrote it; export the version again.` }, 409);
  return text;
}

function howOf(input, { ms, signal }) {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER, { workerData: input });
    let timer = null;
    let over = false;
    const end = (f, v) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', aborted);
      w.removeAllListeners();
      w.on('error', () => {});
      w.terminate();
      f(v);
    };
    const aborted = () => end(reject, new Error('the daemon stopped before its steps were made'));
    timer = setTimeout(() => end(reject, new Error(`its steps took longer than ${ms / 1000} s`)), ms);
    if (signal?.aborted) { aborted(); return; }
    signal?.addEventListener('abort', aborted);
    w.once('message', (how) => end(resolve, how));
    w.once('error', (e) => end(reject, e));
    w.once('exit', (code) => end(reject, new Error(`its steps stopped with code ${code}`)));
  });
}

// The guide of a runner version, made once. made: the versions the same run exported, none of
// which is the base of another. Resolves to the guide id, or null when the version changes
// nothing; rejects when the steps take longer than ms, or signal aborts.
export async function guideForVersion(store, { project, version, run, made = [], ms = GUIDE_MS, signal = null }) {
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
  const how = await howOf({
    oldText: base ? exportText(base) : null, newText: exportText(x), labels: [...assets], concepts: store.listConcepts().map((c) => c.id), evidence,
  }, { ms, signal });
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
    why: 'To make the change yourself, in Final Cut Pro\'s own commands, and see which techniques it uses.',
    subgoals: subgoals.length ? subgoals : [{ label: 'Nothing cut0 can turn into steps', steps: [{ do: 'Compare the two versions by eye: the pitfalls list each change cut0 could not turn into steps.', why: 'cut0 could not turn these changes into steps', check: 'your timeline matches the new version', who: 'owner' }] }],
    app: APP,
    ...(pitfalls.length ? { pitfalls } : {}),
    source_runs: [{ run, ...(base ? { from: base.id } : {}), to: x.id }],
    class: 'D',
  };
  return store.addGuide(DAEMON, project, guide).id;
}

export function createGuideViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/guides') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      store.needProject(project);
      const version = q.get('version');
      if (version !== null && !VERSION.test(version)) throw new Refusal({ field: 'version', fix: 'version is an export id, e.g. "x12".' });
      const guides = store.listGuides({ project }).filter((gd) => version === null || gd.source_runs?.some((r) => r.to === version));
      return { project, ...(version ? { version } : {}), guides };
    },
  };
}
