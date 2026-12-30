// Adding a folder of footage to a project and starting its ingest: the one way in, whoever asked.
// The lead's `cut0 ingest` comes here through the door's ingest tool (door-tools.mjs), the owner's
// own ingest after its event is written (ingest/owner.mjs). Both get the same checks, the same scan
// and the same jobs. What differs is who the project and the folder are written as:
//
//   the lead    the lane that called, as everything a lane writes
//   the owner   cut0 writes them and names the owner's event it carries out (ownerEvent, its id):
//               the store keeps them as the owner's doing
import fs from 'node:fs';
import path from 'node:path';
import { Refusal, isStr } from '../refusal.mjs';
import { CHANGED, folderPlace, stillAt } from './place.mjs';
import { checkShape } from '../door-filter.mjs';
import { createTally, tallyScan, problemSaid } from './why.mjs';
import { MOST_SKIPPED } from '../scan-rules.mjs';

// What a folder's scan left out, in whole sentences with what to do about it: why it failed, a
// folder with nothing in it, what in it could not be read. None while it is not finished, and none
// when it took in everything. It says what the scan found then, without looking again, and no
// sentence names a path or a file.
export function scanSaid(scan) {
  const tally = createTally();
  tallyScan(tally, scan);
  return tally.list().map(problemSaid);
}

// What a folder's scan is told to leave out, or a refusal.
export function skipIn(skip = []) {
  if (!Array.isArray(skip) || skip.length > MOST_SKIPPED || !skip.every((s) => isStr(s) && s.length <= 300 && !path.isAbsolute(s) && !s.split('/').includes('..'))) {
    throw new Refusal({ field: 'skip', fix: 'skip lists what to leave out: names of folders or files, or their paths inside the folder, e.g. ["exports", "old/renders", "frame_#.png"], where # is a number.' });
  }
  return skip;
}

export function createFolderIngest({ store, ingest, dataDir, keyDir = null }) {
  return async function addFolder(env, a, { ownerEvent = null } = {}) {
    if (!isStr(a.folder) || !path.isAbsolute(a.folder)) throw new Refusal({ field: 'folder', fix: 'folder is the absolute path of a folder of footage, stills or sound on this Mac.' });
    const at = folderPlace(a.folder, { keep: [dataDir, keyDir] });
    const { real } = at;
    // The owner's yes is for the folder at this very path.
    if (ownerEvent && !stillAt(a.folder)) throw new Refusal({ field: 'folder', fix: CHANGED }, 409);
    if (!at.named) throw new Refusal({ field: 'folder', fix: 'folder is the absolute path of a folder, as the Finder shows it, e.g. "/Volumes/Work/footage".' });
    if (!at.dir) throw new Refusal({ field: 'folder', fix: fs.existsSync(real) ? 'that is a file, not a folder: give the folder that holds the media.' : 'that folder does not exist on this Mac.' });
    if (at.own) {
      throw new Refusal({ field: 'folder', fix: 'that folder holds cut0\'s own data folder or keys, or is inside them: give a folder of footage, stills or sound.' });
    }
    if (a.title !== undefined) checkShape(a.title, 'title');
    const skip = skipIn(a.skip);
    if (a.derived !== undefined && typeof a.derived !== 'boolean') throw new Refusal({ field: 'derived', fix: 'derived is true to ingest frames, thumbnails and editors\' caches too.' });
    const { created } = store.createProject(env, { id: a.project, title: a.title, owner_event: ownerEvent });
    const { added } = store.addFolder(env, a.project, { path: real, reference: !!a.reference, owner_event: ownerEvent });
    const job = ingest.folder(a.project, real, { reference: !!a.reference, skip, derived: a.derived === true, ...(ownerEvent && a.from ? { from: a.from } : {}), ...(ownerEvent && a.still ? { still: true } : {}) });
    const wait = ingest.waitNote?.();
    const waitNote = wait ? ` ${wait[0].toUpperCase()}${wait.slice(1)}.` : '';
    return {
      project: a.project, job: job.id, created,
      ...(ingest.paused ? { paused: ingest.paused } : {}),
      line: `${created ? 'Created' : 'Using'} project ${a.project}; ${added ? 'added the folder and started' : 'started again'} ingest (job ${job.id}).${waitNote} Progress: read("cut0://project/${a.project}").`,
    };
  };
}
