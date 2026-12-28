// Where cut0 keeps a person's data when nothing says where: beside the clone it runs from, or, for the
// cut0 inside the Mac app, in the Mac's own place for what an app keeps. An app is replaced whole by its
// next version, so nothing of a person's is ever kept in or beside it.
// Only Node's own modules are imported here: bin/cut0.mjs needs it before it looks at Node's version.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The app holds cut0 as Contents/Resources/engine (mac/build.zsh).
const HERE = fileURLToPath(new URL('..', import.meta.url));
export const inApp = (clone = HERE) => /\.app\/Contents\/Resources\/engine$/.test(path.resolve(clone));
// The app itself, which is what starts that cut0, or null for a clone.
export const appOf = (clone = HERE) => (inApp(clone) ? path.resolve(clone, '..', '..', '..') : null);

export function usualData(clone = HERE, home = os.homedir()) {
  return inApp(clone) ? path.join(home, 'Library', 'Application Support', 'cut0', 'data') : path.resolve(clone, '..', 'cut0-data');
}
