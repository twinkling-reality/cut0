// Adding a folder of footage to a project and starting its ingest: the one way in, whoever asked.
// The lead's `cut0 ingest` comes here through the door's ingest tool (door-tools.mjs), the owner's
// own ingest after its event is written (ingest/owner.mjs). Both get the same checks, the same scan
// and the same jobs. What differs is who the project and the folder are written as:
//
//   the lead    the lane that called, as everything a lane writes
//   the owner   cut0 writes them and names the owner's event it carries out (ownerEvent, its id):
//               the store keeps them as the owner's doing
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Refusal, isStr } from '../refusal.mjs';
import { inside } from '../media.mjs';
import { checkShape } from '../door-filter.mjs';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sentence = (s) => { const t = cap(String(s).trim()); return /[.!?]$/.test(t) ? t : `${t}.`; };

// What a folder's scan left out, in whole sentences with what to do about it: why it failed, a
// folder with nothing in it, what in it could not be read. None while it is not finished, and none
export function scanSaid(scan) {
  if (scan?.status === 'failed') return [sentence(scan.error || 'the reason was not kept. Add the folder again to try once more')];
  if (scan?.status !== 'done') return [];
  const n = (k) => Number(scan.data?.[k]) || 0;
  const out = [
    n('closed') ? `${count(n('closed'), 'folder')} inside it could not be read.` : null,
    n('failed') ? `${count(n('failed'), 'file')} could not be read.` : null,
  ].filter(Boolean);
  if (out.length) return [...out, 'Add the folder again to try once more.'];
  return scan.data?.files === 0 ? ['No clips, stills or sound were found in the folder. Put them in it, then add it again.'] : [];
}

export function createFolderIngest({ store, ingest, dataDir, keyDir = null }) {
  return async function addFolder(env, a, { ownerEvent = null } = {}) {
    if (!isStr(a.folder) || !path.isAbsolute(a.folder)) throw new Refusal({ field: 'folder', fix: 'folder is the absolute path of a folder of footage, stills or sound on this Mac.' });
    let real;
    try { real = await fsp.realpath(a.folder); } catch { throw new Refusal({ field: 'folder', fix: 'that folder does not exist on this Mac.' }); }
    if (!fs.statSync(real).isDirectory()) throw new Refusal({ field: 'folder', fix: 'that is a file, not a folder: give the folder that holds the media.' });
    if ([dataDir, keyDir].filter(Boolean).some((own) => inside(own, [real]) || inside(real, [own]))) {
      throw new Refusal({ field: 'folder', fix: 'that folder holds cut0\'s own data folder or keys, or is inside them: give a folder of footage, stills or sound.' });
    }
    if (a.title !== undefined) checkShape(a.title, 'title');
    const skip = a.skip ?? [];
    if (!Array.isArray(skip) || skip.length > 100 || !skip.every((s) => isStr(s) && s.length <= 300 && !path.isAbsolute(s) && !s.split('/').includes('..'))) {
      throw new Refusal({ field: 'skip', fix: 'skip lists folders to leave out: folder names or paths inside the folder, e.g. ["exports", "old/renders"].' });
    }
    if (a.derived !== undefined && typeof a.derived !== 'boolean') throw new Refusal({ field: 'derived', fix: 'derived is true to ingest frames, thumbnails and editors\' caches too.' });
    const { created } = store.createProject(env, { id: a.project, title: a.title, owner_event: ownerEvent });
    const { added } = store.addFolder(env, a.project, { path: real, reference: !!a.reference, owner_event: ownerEvent });
    const job = ingest.folder(a.project, real, { reference: !!a.reference, skip, derived: a.derived === true });
    const wait = ingest.waitNote?.();
    const waitNote = wait ? ` ${wait[0].toUpperCase()}${wait.slice(1)}.` : '';
    return {
      project: a.project, job: job.id, created,
      ...(ingest.paused ? { paused: ingest.paused } : {}),
      line: `${created ? 'Created' : 'Using'} project ${a.project}; ${added ? 'added the folder and started' : 'started again'} ingest (job ${job.id}).${waitNote} Progress: read("cut0://project/${a.project}").`,
    };
  };
}
