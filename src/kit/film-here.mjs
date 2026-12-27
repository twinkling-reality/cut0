// Which film the folder is of that an agent stands in, where nobody says it: the film whose versions cut0 follows there,
// or in the nearest folder above it, else the one whose footage lies there. Read from cut0's records alone; nothing in the
// folder is looked at. Where it is no film's, or that of more than one, it has to be said.
import path from 'node:path';
import { realFolder } from '../ingest/place.mjs';
import { inside } from '../media.mjs';
import { inferProjectRoot, saidRoot } from '../sent-films.mjs';
import { filmFolder, holdsFilm, isIgnoredPath, readProjectFormat } from '../work-folders/project-format.mjs';
import { readSwitches } from '../work-folders/settings.mjs';

// { project, films }: project where there is one; films: the ids of all it could be. folders: those that versions are
// followed in, as the log says.
export function filmHere(store, dir, { folders = readSwitches(store.db).folders } = {}) {
  const here = realFolder(dir); const there = new Set(store.listProjects().map((p) => p.id));
  const one = (ids) => { const films = [...new Set(ids)].filter((id) => there.has(id)); return films.length ? { project: films.length === 1 ? films[0] : null, films } : null; };
  const followed = [...folders].filter(([root, s]) => s.on && s.project && inside(here, [root]));
  const nearest = Math.max(0, ...followed.map(([root]) => root.length));
  const under = store.db.prepare('SELECT DISTINCT project FROM main.asset_paths WHERE substr(path, 1, ?) = ?');
  return one(followed.filter(([root]) => root.length === nearest).map(([, s]) => s.project))
    ?? one([...there].filter((id) => store.folders(id).some((f) => !f.reference && (inside(f.path, [here]) || inside(here, [f.path])))))
    ?? one(under.all(here.length + 1, `${here}/`).map((r) => r.project))
    ?? { project: null, films: [] };
}
// The folder that is followed for a film and holds this one, or is it; null where none does.
export const followedFor = (store, project, here) => [...readSwitches(store.db).folders].filter(([root, s]) => s.on && s.project === project && inside(here, [root])).map(([root]) => root).sort((a, b) => b.length - a.length)[0] ?? null;
// Whether cut0 has the cuts that are sent from this folder on the film's page, also where it has not read its lists yet: { in_cut0 },
// and film_folder where it has those of another folder of the same film.
export function cutsFrom(store, project, dir) {
  const here = realFolder(dir); const at = inferProjectRoot(store, project); if (at && realFolder(at) === here) return { in_cut0: true };
  const root = followedFor(store, project, here); if (!root) return { in_cut0: false };
  const said = saidRoot(store, project); const rel = path.relative(root, here);
  if (!said && !(rel && isIgnoredPath(path.join(rel, 'film', 'v1', '_.tsv'), readProjectFormat(root, store, project))) && filmFolder(store, project, root, rel ? [rel] : null) === (rel ? here : root)) return { in_cut0: true };
  return { in_cut0: false, film_folder: said ?? (at && realFolder(at) !== here ? at : root) };
}
// The folder inside this one in which the film of this one is made, where an agent began it in a folder of its own: whoever goes on
// with it another day stands in the folder that is followed. Null where this one holds the film, or is none that is followed, or is
// that of another film than the one that was named.
export function madeInside(store, dir, named = null) {
  if (holdsFilm(dir)) return null;
  const here = realFolder(dir); const { project } = filmHere(store, dir); if (!project || (named && named !== project) || followedFor(store, project, here) !== here) return null;
  const at = filmFolder(store, project, here); return at === here ? null : at;
}
// What is said to whoever begins a film in a folder inside the one cut0 has for it; null where there is nothing to say.
export function insideOne(store, dir) {
  const here = realFolder(dir); const { project } = filmHere(store, dir); const root = project && followedFor(store, project, here);
  return root && root !== here ? `This is inside ${root}, which is the film's own folder in cut0. Begin the film there and not here: cut0 kit init ${JSON.stringify(root)}. Whoever goes on with it another day looks there.` : null;
}
// What is said where it is not one film's. how: the command as it would be with it.
export const whichFilm = (films, how = '--project <id>') => `Say which film it is: ${how}.${films.length > 1 ? ` This folder is one of ${films.length} films: ${films.slice(0, 8).join(', ')}${films.length > 8 ? ' and more' : ''}.` : ''}`;
