// The owner's own ingest: a folder of footage added from the board, as an owner event of kind
// "connector" (written through /api/owner/begin and finish, like every owner action, and signed
// with the passkey once one is enrolled):
//
//   { op: 'ingest', project: 'film', folder: '/absolute/path', title: 'Film' }
//
// title names the project when this folder is its first (its id, when no title is given); for a
// project that exists it is left out of the event. Once the event is written cut0 starts the ingest
// `cut0 ingest --project --folder --title` starts, by the same function (ingest/folder.mjs), and
// skip names what in the folder is left out, as --skip does: one scan of the folder, the same jobs,
// the same settings. There is no second way of ingesting, and nothing is sent anywhere. The folder
// is kept as its real path, class N: it never leaves cut0, and no refusal names it.
//
// What the owner did is the owner's: this event says it, signed. The project and folder events that
// follow are cut0's own, as the owner writes no event of those kinds and every event of the owner's
// carries the owner's proof; each names this event (owner_event), so the store keeps the project
// and the folder as made by the owner, never by the lead.
//
// The folder is checked as a work folder's is (place.mjs), and once more: a real folder on this Mac
// that cut0 can open, absolute, not a whole disk, not the home folder or one that holds it, not a
// folder cut0 keeps its own files in, whatever its path is typed as. A folder the project has already
// is refused and nothing is started twice, unless its last scan left something out (scanSaid): then it
// is looked at again, and a clip that is in already is not read again.
//
// look: the same folder before that, its name and how many clips are in it (POST /api/owner/count-folder),
// or the same refusal. It reads nothing in, writes nothing, and allows nothing: the act checks again.
//
// The same is checked again as the event is written and as the ingest starts: what is read in is the
// folder the owner was shown and signed, never another one put in its place since.
//
// How far a folder is comes from what the engine keeps already: its scan job and the jobs on the
// clips under it (folderProgress). The owner reads it per folder in /api/board/folders: a few
// words for the folder's row, and apart from them why nothing moves now and what went wrong.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Refusal, DAEMON, checkProjectId, unknownFields, singleLine, requestMeta } from '../refusal.mjs';
import { checkShape } from '../door-filter.mjs';
import { CHANGED, folderPlace, stillAt } from './place.mjs';
import { createFolderIngest, scanSaid, skipIn } from './folder.mjs';
import { OUT, leaving } from '../clips-out.mjs';
import { copyIndexOf } from '../copies.mjs';
import { listMedia } from './common.mjs';
import { problemsOf } from './again.mjs';
import { problemSaid } from './why.mjs';
import { broughtBy, filesSaid } from '../clip-numbers.mjs';
import { ALL_BUT_FIRST, FIRST_STEPS, SLOWLY, isFirstStep } from './scheduler.mjs';
import { LATER_TIER } from '../store.mjs';

export const SOURCE = 'ingest';
// Taking a folder out again, the owner's alone: { op: 'take_out', project, folder }, an event of the same
// kind with a source of its own. Nothing is deleted: its clips leave the film but for those a version
// uses (clips-out.mjs), what runs for them stops, and the same folder added again has them back as they
// were, with nothing analysed twice. leaving: what it would do, for the question before it.
const MAX_PATH = 1024;
const LIVE = new Set(['queued', 'running']);
const LOOK_MS = 3000;

// What a refusal says. None carries a path.
export const FIX = Object.freeze({
  absolute: 'folder is the absolute path of one folder of footage on this Mac, e.g. "/Volumes/Work/footage".',
  missing: 'there is no folder at that path on this Mac: give the absolute path of the folder the footage is in.',
  wide: 'that is a whole disk or your home folder: choose the folder in it that the footage is in.',
  own: 'folder is, holds or sits in a folder cut0 keeps its own files in: give the folder the footage is in.',
  denied: 'folder cannot be opened: macOS did not let cut0 read it. In System Settings, Privacy & Security, Files and Folders, allow the program cut0 runs in, then add the folder again.',
  closed: 'folder cannot be opened: its permissions do not let cut0 read it. Change them, then add the folder again.',
  changed: CHANGED,
  title: 'title is a short single-line name for the film, up to 200 characters.',
  reading: 'folder is in this project already and is being read in now: nothing was started again.',
  added: 'folder is in this project already: nothing was started again.',
  twice: 'folder is named twice: add it once.',
  notIn: 'that folder is not in this film.',
});

// Said while ingest holds back for this Mac (its load or memory gate, which the status line names).
export const BUSY = 'This Mac is busy now. Reading in goes on by itself when it is not.';
// The same while the steps go on all the same, a few at a time (scheduler.mjs).
export const SLOW = 'This Mac is busy now. Reading in goes on all the same, more slowly.';

// Why a folder cannot be read, or null when it can: nothing in it is kept here.
function closedWhy(real, open) {
  try { open(real); return null; } catch (e) { return e?.code === 'EPERM' ? FIX.denied : e?.code === 'EACCES' ? FIX.closed : FIX.missing; }
}
// Its code, so that the page in the Mac app can open the very place where that is allowed.
const closed = (why) => new Refusal({ field: 'folder', fix: why, ...(why === FIX.denied ? { code: 'denied' } : {}) }, why === FIX.missing ? 404 : 403);
const openFolder = (dir) => { const d = fs.opendirSync(dir); try { d.readSync(); } finally { d.closeSync(); } };

// keep: the folders cut0 keeps its own files in (the data folder, the key folder): never ingested.
// stat and open are the system calls, given so a test can stand in a disk or a closed folder.
export function validateOwnerIngest(input, { keep = [], stat = fs.statSync, open = openFolder } = {}) {
  const bad = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  const extra = unknownFields(input ?? {}, ['project', 'folder', 'title', 'skip'], { what: 'adding a folder of footage' });
  if (extra.length) throw new Refusal(extra);
  const { project, folder, title } = input ?? {};
  const skip = skipIn(input?.skip);
  checkProjectId(project, 'project');
  const real = footageFolder(folder, { keep, stat, open });
  let name = null;
  if (title !== undefined) {
    name = typeof title === 'string' ? singleLine(title, 200) : '';
    if (!name) bad('title', FIX.title);
    // The door refuses a title shaped like a path or a file name: said here, before anything is written.
    checkShape(name, 'title');
  }
  return { source: SOURCE, project, folder: real, ...(name ? { title: name } : {}), ...(skip.length ? { skip } : {}) };
}

// The one plain path of a folder cut0 reads footage from, or a refusal that says why it does not.
function footageFolder(folder, { keep = [], stat = fs.statSync, open = openFolder } = {}) {
  const bad = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  if (typeof folder !== 'string' || !folder || folder.length > MAX_PATH || folder.includes('\0') || !path.isAbsolute(folder)) bad('folder', FIX.absolute);
  const at = folderPlace(folder, { keep, stat });
  const { real } = at;
  if (!at.named) bad('folder', FIX.absolute);
  if (!at.dir) bad('folder', FIX.missing, 404);
  if (at.disk || at.home) bad('folder', FIX.wide);
  if (at.own) bad('folder', FIX.own);
  const why = closedWhy(real, open);
  if (why) throw closed(why);
  return real;
}

// Said of what is not finished, so never 100.
const percent = (done, total) => `${Math.min(99, Math.floor((done / total) * 100))} percent`;

// How far the reading-in of one folder of a project is, from the jobs the engine keeps: its newest
// scan, and the newest job of each kind on a clip of the project whose file is under the folder.
// Null for a folder no scan was queued for. `wait` is what ingest waits on now (its load or memory
// gate), or null; `needs` what is known of the tools on this Mac (needs.mjs); with `names` the files
// that were left out are named, for the owner alone.
//
//   state     waiting (the scan is queued), finding (the scan runs), reading (jobs on its clips
//             are not finished), done, partly (nothing runs, and something failed or was left
//             out), or failed (the scan failed)
//   line      the same in a few plain words, so that it fits beside a folder's name: how much of it
//             is done, in percent, or what is wrong
//   waiting   why nothing moves now, while the folder is not finished and ingest waits (BUSY, or SLOW where its
//             turn comes all the same)
//   problems  what failed or was left out, by cause (why.mjs): why, how many, and what fixes it
//   wrong     the same in whole sentences, without the files of a kind cut0 does not read
//   files     while finding: how many files were looked at, of how many
//   steps     the jobs on its clips: finished (done or skipped), total, failed
//   unreadable  files the scan could not read, when there are any
//   fresh     files put into the folder since, which are read in when the owner says so; growing: those still being copied
//   job       the scan's id
export function folderProgress(store, project, folder, { wait = null, needs = null, names = false, shut } = {}) {
  const scan = store.jobFor('scan', folder, project);
  if (!scan) return null;
  const base = folder.endsWith(path.sep) ? folder : folder + path.sep;
  // Every path under the folder: from "<folder>/" up to, not with, "<folder>0" (the character after "/").
  // A step that was run again counts as its newest run. The last one, which makes its pictures
  // searchable, takes long and nothing waits for it: a folder is read in without it.
  const rows = store.db.prepare(`SELECT status, count(*) AS n FROM (SELECT max(id), status FROM jobs WHERE project = ? AND kind <> 'scan' AND NOT (kind = 'visual-embed' AND status IN ('queued', 'running'))
    AND ref IN (SELECT asset FROM asset_paths WHERE project = ? AND path >= ? AND path < ?) GROUP BY ref, kind) GROUP BY status`)
    .all(project, project, base, `${base.slice(0, -1)}0`);
  const by = Object.fromEntries(rows.map((r) => [r.status, r.n]));
  // Whether a step is left that goes on over the load limit: none that ran out of time and waits for room. any: where all of them
  // go on, one that could start: what is caught up on for clips from before only when all else is done. Else a first one that waits for no other kind of step (the look at a copy of a clip waits for the
  // movement of both), nor for one that ran out of time.
  const goesOn = (any) => store.db.prepare(`SELECT kind, min(tier) AS tier FROM jobs WHERE project = ? AND status = 'queued' AND json_extract(data, '$.late') IS NULL AND ref IN (SELECT asset FROM asset_paths WHERE project = ? AND path >= ? AND path < ?)
    AND ${any ? 'waiting = 0' : "NOT EXISTS (SELECT 1 FROM job_deps x JOIN main.jobs w ON w.id = x.dep WHERE x.job = jobs.id AND (w.kind NOT IN (SELECT value FROM json_each(?)) OR json_extract(w.data, '$.late') IS NOT NULL))"} GROUP BY kind`)
    .all(project, project, base, `${base.slice(0, -1)}0`, ...(any ? [] : [JSON.stringify(FIRST_STEPS)])).some((j) => (any ? j.tier < LATER_TIER || !store.beforeLater() : isFirstStep(j)));
  const total = rows.reduce((s, r) => s + r.n, 0);
  const open = (by.queued ?? 0) + (by.running ?? 0);
  const steps = { finished: (by.done ?? 0) + (by.skipped ?? 0), total, failed: by.failed ?? 0 };
  const held = !wait || by.running ? {} : { waiting: (wait.endsWith(SLOWLY) || wait.endsWith(ALL_BUT_FIRST)) && (scan.status === 'queued' || goesOn(wait.endsWith(SLOWLY))) ? SLOW : BUSY };
  const out = (state, line, more = {}) => ({ state, line, ...more, job: scan.id, steps });
  if (scan.status === 'queued') return out('waiting', 'Waiting to start', held);
  if (scan.status === 'running') {
    const p = scan.live_progress;
    const files = p && p.total > 0 ? { done: Math.min(p.done, p.total), total: p.total } : null;
    return out('finding', files ? `Finding clips, ${percent(files.done, files.total)}` : 'Finding clips', files ? { files } : {});
  }
  const problems = problemsOf(store, project, { folder, needs, names, shut });
  const wrong = problems.filter((p) => p.fault);
  const said = problems.filter((p) => p.why !== 'kind');
  const unreadable = Number(scan.data?.failed) || 0;
  const brought = scan.status === 'done' ? broughtBy(store, project, folder, unreadable) : null;
  const more = {
    ...(brought?.files ? { brought: filesSaid(brought) } : {}),
    ...(unreadable ? { unreadable } : {}), ...(scan.data?.here?.fresh ? { fresh: scan.data.here.fresh } : {}), ...(scan.data?.here?.growing ? { growing: scan.data.here.growing } : {}), ...(problems.length ? { problems } : {}), ...(said.length ? { wrong: said.map(problemSaid).join(' ') } : {}),
  };
  if (scan.status !== 'done') return out('failed', wrong[0]?.row ?? 'Could not be read', more);
  if (open) return out('reading', `Reading in, ${percent(steps.finished, total)}`, { ...held, ...more });
  if (wrong.length) return out('partly', wrong[0].row, more);
  return out('done', total || Number(scan.data?.files) ? 'Read in' : 'Nothing read in', more);
}

// ingest: the daemon's ingest, which the shared function (ingest/folder.mjs) starts.
export function createOwnerIngest({ store, ingest, dataDir, keyDir = null }) {
  const addFolder = createFolderIngest({ store, ingest, dataDir, keyDir });
  const wait = () => ingest.waitNote?.() ?? null;
  // A folder the project has already is refused, unless it was never looked at, its last scan left
  // something out or files were put into it since (count-here.mjs).
  const again = (project, folder) => {
    if (!store.getProject(project) || !store.folders(project).some((f) => f.path === folder)) return;
    const scan = store.jobFor('scan', folder, project);
    if (!scan || scanSaid(scan).length || (scan.status === 'done' && scan.data?.here?.fresh)) return;
    throw new Refusal({ field: 'folder', code: 'in-film', fix: LIVE.has(scan.status) ? FIX.reading : FIX.added }, 409);
  };

  const keep = [dataDir, keyDir];
  // What is in a folder the owner chose, before he adds it: its name and how many clips reading it in
  // would find (the same list: listMedia). Nothing is read in, written or kept, and nothing is named but
  // the folder. more: it was looked at for LOOK_MS and there is more of it. A folder reading in would
  // refuse is refused here, in the same words, and with a project also one that is in it already.
  async function look(input) {
    const extra = unknownFields(input ?? {}, ['folder', 'project'], { what: 'looking at a folder' });
    if (extra.length) throw new Refusal(extra);
    const folder = input?.folder;
    // macOS may ask him here whether cut0 may read that place, and waits: nothing else of cut0 does.
    if (typeof folder === 'string' && path.isAbsolute(folder) && !folder.includes('\0')) await fsp.readdir(folder).catch(() => {});
    const real = footageFolder(folder, { keep });
    if (typeof input.project === 'string') again(input.project, real);
    const until = Date.now() + LOOK_MS;
    let more = false;
    const files = await listMedia(real, { skip: keep.filter(Boolean), stop: () => (more ||= Date.now() > until) }).catch((e) => { throw e?.code ? closed(closedWhy(real, () => { throw e; })) : e; });
    return { name: path.basename(real), clips: files.length, ...(more ? { more } : {}) };
  }
  // The folder the owner said yes to, looked at again: still at its path, and still one cut0 reads in.
  const same = (project, folder) => {
    if (fs.existsSync(folder) && !stillAt(folder)) throw new Refusal({ field: 'folder', fix: FIX.changed }, 409);
    validateOwnerIngest({ project, folder }, { keep });
  };

  // from: the film the folder is moved out of in the same touch (setup/film-changes.mjs): it is read in as it was
  // there, and what was found in its clips comes with it.
  function ingestDraft(input, request, { from = null } = {}) {
    const c = validateOwnerIngest(input, { keep });
    const fresh = !store.getProject(c.project);
    again(c.project, c.folder);
    const { title, ...rest } = c;
    return {
      kind: 'connector', project: c.project, ref: null, about: null, class: 'N',
      payload: { ...rest, ...(fresh ? { title: title ?? c.project } : {}), ...(from ? { from } : {}), request: requestMeta(request) },
      // As it is written: not twice in one touch, not added by another since begin, still that folder.
      check: (before) => {
        if (before.some((d) => d.kind === 'connector' && d.payload?.source === SOURCE && d.project === c.project && d.payload.folder === c.folder)) {
          throw new Refusal({ field: 'folder', fix: FIX.twice }, 409);
        }
        again(c.project, c.folder);
        same(c.project, c.folder);
      },
    };
  }
  store.ownerOp('ingest', (input, request) => ingestDraft(input, request));

  // The folder of the film that is meant, as it was added.
  const inFilm = (input, what) => {
    const extra = unknownFields(input ?? {}, ['project', 'folder'], { what });
    if (extra.length) throw new Refusal(extra);
    checkProjectId(input?.project, 'project');
    store.needProject(input.project);
    const given = typeof input.folder === 'string' && path.isAbsolute(input.folder) ? path.resolve(input.folder) : null;
    const f = given && store.folders(input.project).find((x) => path.resolve(x.path) === given);
    if (!f) throw new Refusal({ field: 'folder', fix: FIX.notIn }, 404);
    return { project: input.project, folder: f.path };
  };
  const outDraft = (input, request) => {
    const c = inFilm(input, 'taking a folder out');
    return {
      kind: 'connector', project: c.project, ref: null, about: null, class: 'N', payload: { source: OUT, folder: c.folder, request: requestMeta(request) },
      // As it is written: not taken out by another window since.
      check: () => { inFilm(c, 'taking a folder out'); },
    };
  };
  store.ownerOp('take_out', outDraft);

  const readEvent = store.db.prepare('SELECT kind, project, payload FROM events WHERE id = ?');
  const asReference = (p) => store.folders(p.from, { ever: true }).find((f) => f.path === p.folder)?.reference === true;
  return {
    draft: ingestDraft, draftOut: outDraft,
    look,
    leaving: (input) => { const c = inFilm(input, 'asking what a folder would take with it'); return { name: path.basename(c.folder), ...leaving(store.db, c.project, c.folder, copyIndexOf(store, c.project).siblingsOf) }; },
    progress: (project, folder) => folderProgress(store, project, folder, { wait: wait(), needs: ingest.needs }),

    // After an owner action is written: start the ingest of each folder in it, as `cut0 ingest`
    // does, and say that it started. A start that is refused says why.
    async written(list) {
      const all = [];
      for (const w of list) {
        const ev = readEvent.get(w.id);
        if (ev?.kind !== 'connector') continue;
        let p = null;
        try { p = JSON.parse(ev.payload); } catch { continue; }
        // What was started for the clips that left is stopped; what waits for them waits.
        if (p?.source === OUT) { ingest.stopHidden(); continue; }
        if (p?.source !== SOURCE || typeof p.folder !== 'string') continue;
        try {
          same(ev.project, p.folder);
          // A folder looked at again leaves out what it left out before.
          const { skip: left, derived } = store.jobFor('scan', p.folder, p.from ?? ev.project)?.data ?? {};
          const skip = p.skip ?? left;
          // One that is in the film already stays what it was, and what is still being copied into it waits.
          const had = p.from ? null : store.folders(ev.project).find((f) => f.path === p.folder);
          const r = await addFolder(DAEMON, { project: ev.project, folder: p.folder, ...(p.title ? { title: p.title } : {}), ...(skip ? { skip } : {}), ...(p.from ? { from: p.from, reference: asReference(p), derived: derived === true } : {}), ...(had ? { reference: had.reference, derived: derived === true, still: !!store.jobFor('scan', p.folder, ev.project)?.data?.here?.fresh } : {}) }, { ownerEvent: p.owner_event ?? w.id });
          const progress = folderProgress(store, ev.project, p.folder, { wait: wait(), needs: ingest.needs });
          all.push({
            project: ev.project, created: !!r.created, job: r.job, progress,
            line: `${r.created ? 'Made the project, added the folder' : 'Added the folder'} and started reading it in.${progress?.waiting ? ` ${progress.waiting}` : ''}`,
          });
        } catch (e) {
          if (e?.name !== 'Refusal') throw e;
          // It left the other film in the same touch: it is in none of them only until here.
          if (p.from) store.addFolder(DAEMON, p.from, { path: p.folder, reference: asReference(p), owner_event: p.owner_event ?? w.id });
          all.push({ project: ev.project, refused: e.problems.map((x) => x.fix).join(' ') });
        }
      }
      if (!all.length) return {};
      return { ingest: all[0], ...(all.length > 1 ? { ingests: all } : {}) };
    },
  };
}
