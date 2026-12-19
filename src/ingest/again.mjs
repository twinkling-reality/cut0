// Trying again what failed, once the reason is put right: the owner's from a folder's row in Settings
// (POST /api/owner/try-again), and the lead's from the command line (the door's ingest tool with
// retry_failed). It is asked for each time; cut0 never starts it alone.
//
// What is queued is what failed and nothing else. A step that finished is not run again, and a
// folder looked through again takes in only files that are not in yet. The Mac and the files are
// looked at first: while a tool is still missing or a folder still closed, what failed for it is
// left as it is, and the answer says so.
import { Refusal } from '../refusal.mjs';
import { failedSteps, createStepLook, createTally, tallyScan, tallySteps, problemSaid, count, isNeed, FILE_WHYS, WHYS } from './why.mjs';
import { NEEDS } from '../needs.mjs';

const lowerFirst = (s) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

// shut looks at a file or folder (why.mjs shutWhy, unless another is given).
export function createTryAgain({ store, needs, extractor, retryFailed, handledBy, rescan, shut }) {
  // folder: one folder of the project, as the owner asks; with none, the whole project.
  // why:    only what failed for this cause (a cause of why.mjs).
  // all:    every failed step, whatever stopped it.
  return async function tryAgain(project, { folder = null, why = null, all = false } = {}) {
    store.needProject(project);
    if (folder !== null && !store.folders(project).some((f) => f.path === folder)) throw new Refusal({ field: 'folder', fix: 'folder is not a folder of footage of this project.' }, 404);
    if (why !== null && !WHYS.includes(why)) throw new Refusal({ field: 'why', fix: `why is one of ${WHYS.join(', ')}.` });
    await needs.look({ maxAge: 0 });
    const wanted = (w) => why === null || w === why;
    const before = problemsOf(store, project, { folder, needs, shut });

    // What is put right is tried. With nothing put right, the owner's press on a folder tries what
    // stands first there, where trying may help: a cause that is not known, a disk with some space,
    // files to look at again. What else is wrong keeps its turn.
    const first = folder !== null && why === null && !before.some((p) => p.ready) ? before[0]?.why ?? null : null;
    const asked = (w) => why !== null || w === first;
    const look = createStepLook(store, project, { folder, needs, shut });
    const picked = new Map();
    for (const s of failedSteps(store, project, folder)) {
      const now = look(s);
      if (!wanted(s.why) && !wanted(now.why)) continue;
      if (now.ready || needs.mayWork(now.why) || (asked(now.why) && ['disk', 'other', 'job-programs'].includes(now.why))) picked.set(s.id, now.ready && NEEDS[now.why] ? NEEDS[now.why].now : 'asked for again');
    }
    // The folders whose scan failed or left something out, where looking again may find it.
    const scans = [];
    if (needs.state('ffprobe')?.ready !== false) {
      for (const f of folder !== null ? [folder] : store.folders(project).map((x) => x.path)) {
        const scan = store.jobFor('scan', f, project);
        const tally = createTally({ needs });
        tallyScan(tally, scan, { folder: f, needs, shut });
        if (tally.list().some((p) => wanted(p.why) && (p.ready || ((all || asked(p.why)) && p.again)))) scans.push(scan);
      }
    }
    if (folder !== null && !picked.size && !scans.length) {
      const stop = before.find((p) => wanted(p.why));
      throw new Refusal({ field: 'folder', fix: stop ? `Not tried: ${lowerFirst(stop.row)}.` : 'Nothing here failed: there is nothing to try again.' }, 409);
    }
    extractor?.forget?.();
    const out = retryFailed(project, all ? { all: true } : { pick: (j) => picked.get(j.id) ?? (folder === null && why === null ? handledBy(j)?.why ?? null : null) });
    for (const scan of scans) rescan(project, scan);
    const left = problemsOf(store, project, { folder, needs, shut }).filter((p) => p.why !== 'kind');
    // said: for a folder what was started, for a project what is still wrong. Neither names a file.
    const said = folder === null ? left.map(({ said: words, ...p }) => problemSaid(p)) : [
      out.requeued ? `${count(out.requeued, 'task')} queued again.` : null, scans.length ? 'Looking through the folder again.' : null,
    ].filter(Boolean);
    return { ...out, scans: scans.length, said: said.join(' ') };
  };
}

// What is wrong in one folder of a project, or in all of it: the newest scan of each folder and the
// newest run of each step, gathered by cause (why.mjs), the first one the one to fix first. The
// files are named for the owner alone (names); without scans, only the steps.
export function problemsOf(store, project, { folder = null, needs = null, shut, names = false, scans = true } = {}) {
  const tally = createTally({ needs });
  if (scans) for (const f of folder !== null ? [folder] : store.folders(project).map((x) => x.path)) tallyScan(tally, store.jobFor('scan', f, project), { folder: f, needs, shut });
  tallySteps(tally, store, project, { folder, needs, shut });
  return tally.list().map(({ names: files, ...p }) => (names && files.length ? { ...p, names: files } : p));
}

// Whether anything in a project failed for a tool, so that the tools are worth asking about.
export const waitsOnTool = (store, project = null) => !!store.db.prepare(`SELECT 1 FROM jobs WHERE status = 'failed' ${project ? 'AND project = ?' : ''}
  AND json_extract(data, '$.why') IN (${Object.keys(NEEDS).map(() => '?').join(', ')}) LIMIT 1`).get(...(project ? [project] : []), ...Object.keys(NEEDS));

// What failed in a project by what was being made of its clips, the kind of job: { <kind>: { clips,
// why, ready, reason, fix } }, with `now` in place of both where what stopped it is put right. The
// cause is the one to fix first, in a few plain words; it names no file.
export function failedKinds(store, project, { needs = null, shut } = {}) {
  const look = createStepLook(store, project, { needs, shut });
  const kinds = new Map();
  for (const s of failedSteps(store, project)) {
    const { why, ready } = look(s);
    if (!kinds.has(s.kind)) kinds.set(s.kind, { clips: 0, tally: createTally({ needs }) });
    const k = kinds.get(s.kind);
    k.clips += 1;
    k.tally.add(why, ready, { steps: 1, ...(why === 'other' ? { said: s.error } : {}), ...(FILE_WHYS.includes(why) ? { ref: s.ref } : {}) });
  }
  return Object.fromEntries([...kinds].map(([kind, { clips, tally }]) => {
    const [p] = tally.list();
    const reason = isNeed(p.why) ? p.say ?? p.row : p.why === 'other' ? p.said ?? 'The reason was not kept.' : p.line;
    return [kind, { clips, why: p.why, ready: p.ready, ...(p.ready ? { now: p.now } : { reason, ...(p.fix ? { fix: p.fix } : {}) }) }];
  }));
}
