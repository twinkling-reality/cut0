// The clips and songs of a film whose files lie in one folder, by the names they have there: what `cut0 kit clips` lists
// and `cut0 kit footage` tells all it knows of. Files anywhere else are left out.
import fs from 'node:fs';
import path from 'node:path';
import { clipNumbers } from '../clip-numbers.mjs';
import { filmSongs } from '../film-songs.mjs';

// Whether cut0 still goes through a folder of the film, so that more clips may come. Not one that was taken out of the
// film again (clips-out.mjs).
export const findingClips = (store, project) => !!store.db.prepare("SELECT 1 FROM jobs WHERE project = ? AND kind = 'scan' AND status IN ('queued', 'running') LIMIT 1").get(project);

// { root, files: [{ asset, also, clip }], reading }, by name. also: the other places in the folder where the same file
// lies; reading: whether cut0 is still going through the folder.
export function filesIn(store, project, dir) { const root = fs.realpathSync(path.resolve(dir)); return { root, ...filesAt(store, project, root) }; }
// The same by its whole path alone, with nothing on the disk looked at.
export function filesAt(store, project, root) {
  const pathsOf = store.db.prepare('SELECT path FROM asset_paths WHERE asset = ? ORDER BY path');
  const { of } = clipNumbers(store, project); // with its number, as "#358" names it
  const files = store.listAssets(project).flatMap((x) => {
    const [at, ...also] = pathsOf.all(x.id).filter((r) => path.isAbsolute(r.path)).map((r) => path.relative(root, r.path)).filter((p) => p && !p.startsWith('..') && !path.isAbsolute(p));
    return at ? [{ asset: x, also, clip: { file: at, media: x.id, ...(of.has(x.id) ? { number: of.get(x.id) } : {}), type: x.type, seconds: Number(x.duration) || null, fps: Number(x.fps) || null, size: x.width ? `${x.width}x${x.height}` : null } }] : [];
  }).sort((a, b) => a.clip.file.localeCompare(b.clip.file, 'en', { numeric: true }));
  return { files, reading: findingClips(store, project) };
}
// The songs of the film that lie in this folder and are no clips of it (film-songs.mjs), in the same form: for whoever names a song.
export function songsBeside(store, project, root) {
  return filmSongs(store, project).flatMap((s) => {
    const [at, ...also] = s.files.map((f) => path.relative(root, f)).filter((p) => p && !p.startsWith('..') && !path.isAbsolute(p));
    return at ? [{ asset: { id: s.media, type: 'audio', duration: s.seconds }, also, clip: { file: at, media: s.media, type: 'audio', seconds: s.seconds, fps: null, size: null } }] : [];
  });
}
