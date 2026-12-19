// Pointing at the file of a held clip in the Mac's own Finder. A held clip's pictures and sound are served to
// nobody, the owner's page included (media.mjs serveMedia), so this is how the owner sees what it is.
//
// It is the owner's alone, as choosing a folder is (choose.mjs): the route is under /api/owner (daemon.mjs),
// which takes the board page with the owner's session, no agent's key and no signed link. It writes nothing,
// opens no file and gives no path back. The request names a clip; the path is the one cut0 recorded for it.
//
// What runs is macOS's own `open -R`, given that path as one argument and never through a shell.
import fs from 'node:fs';
import { Refusal, checkProjectId, unknownFields } from '../refusal.mjs';
import { contentId } from '../media.mjs';
import { runProgram } from '../doctor-probes.mjs';
import { ownScreen } from './choose.mjs';

const OPEN = '/usr/bin/open';
const OPEN_MS = 10000;

// The program that shows it, or null where the Mac's screen is not the owner's to look at (choose.mjs ownScreen).
export const finderProgram = ({ named = null, ...at } = {}) => (named ? [...named] : ownScreen(at) ? [OPEN] : null);

// The first file recorded for a clip in the film that is there and still the clip: not another file that has
// taken its name.
async function fileOf(store, project, id) {
  for (const { path: p } of store.assetPaths(id, project)) {
    if (!p.startsWith('/')) continue;
    try { if (fs.statSync(p).isFile() && (await contentId(p)).id === id) return p; } catch { /* gone, or not to be read */ }
  }
  return null;
}

export function createFinder({ store, program = null, log = () => {} } = {}) {
  return {
    // Answers { shown: true }, or { none: true } where Finder cannot be opened.
    async show(body) {
      const bad = unknownFields(body ?? {}, ['project', 'asset'], { what: 'showing a clip in Finder' });
      if (bad.length) throw new Refusal(bad);
      const { project, asset } = body ?? {};
      checkProjectId(project, 'project');
      if (typeof asset !== 'string' || !/^a[0-9a-f]{16}$/.test(asset) || !store.inProject(project, asset)) throw new Refusal({ field: 'asset', fix: 'asset is the id of a clip of this film.' }, 404);
      if (store.heldOf(asset) !== true) throw new Refusal({ field: 'asset', fix: 'this clip is not held back: it plays on the page.' }, 409);
      const file = await fileOf(store, project, asset);
      if (!file) throw new Refusal({ field: 'asset', fix: 'The file is not there any more.', code: 'gone' }, 404);
      if (!program) return { none: true };
      const r = await runProgram(program[0], [...program.slice(1), '-R', file], { timeoutMs: OPEN_MS });
      if (r.code === 0) return { shown: true };
      log(`a held clip could not be shown in Finder (${r.missing ? 'no open' : r.timedOut ? 'no answer' : `code ${r.code}`})`);
      return { none: true };
    },
  };
}
