// A chat's hook lines put in its project's settings and the folder kept beside its key, so that they can
// be taken out again: what `cut0 hooks add` does after its yes, and the one yes of `cut0 use` with it.
import { foldersOf, dropKey, keepFolders } from '../agent-loop/connection.mjs';
import { hookLine } from '../agent-loop/lines.mjs';
import { add, planAdd } from './hook-settings.mjs';

// plan: as it was shown, else made now. by: what asked for it, kept with the folder.
export function putLines({ folder, lane, keyDir, plan = null, by = null }) {
  const p = plan ?? planAdd(folder, hookLine(lane, keyDir));
  const record = (l) => foldersOf(keyDir, l).find((f) => f.folder === folder) ?? null;
  try { add(p); } catch (e) { if (!foldersOf(keyDir, lane).length) dropKey(keyDir, lane); throw e; }
  const was = [lane, ...p.replaces].map(record).find(Boolean)?.made;
  for (const l of p.replaces) if (l !== lane) keepFolders(keyDir, l, foldersOf(keyDir, l).filter((f) => f.folder !== folder));
  keepFolders(keyDir, lane, [...foldersOf(keyDir, lane).filter((f) => f.folder !== folder), { folder, made: p.replaces.length ? was ?? null : p.made, ...(by ? { by } : {}) }]);
  return p;
}
