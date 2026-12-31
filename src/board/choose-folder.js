// A folder chosen in the Mac's own window, wherever a folder is asked for: nobody types a path. In the Mac
// app the app opens the window (mac/App.swift) and cut0 is never asked for a second one; in a browser
// cut0 opens it (src/ingest/choose.mjs). Where neither can, the path is typed.
import { Refused } from './api.js';
import { CHOOSES, shut } from './mac-app.js';
import { sends } from './answered.js';

const app = () => globalThis.webkit?.messageHandlers?.folder ?? null;
let inApp = false;

// { folder }, its full path; { none: true } where no window can open; null when none was chosen, or
// another press opened the window again. what: 'footage', or 'versions' for a folder agents save in.
export async function chooseFolder(api, what = 'footage') {
  if (app()) {
    if (inApp) return null;
    inApp = true;
    try {
      const p = await sends(app().postMessage(what), { waits: CHOOSES });
      return typeof p === 'string' && p.startsWith('/') ? { folder: p } : null;
    } catch { return null; } finally { inApp = false; }
  }
  try {
    const a = await api.post('/api/owner/choose-folder', { what }, { waits: CHOOSES });
    return a?.none ? { none: true } : a?.folder ? { folder: a.folder } : null;
  } catch (e) {
    if (!(e instanceof Refused) || e.gone) throw e;
    return { none: true };
  }
}

// The name a folder is shown by: its path is never on the screen.
export const nameOfFolder = (folder) => String(folder).split('/').filter(Boolean).at(-1) ?? '';
export const foundIn = (a) => (a.clips ? `${a.more ? 'over ' : ''}${a.clips} clip${a.clips === 1 ? '' : 's'}` : a.more ? '' : 'No clips cut0 can read');
export const IN_FILM = 'In the film already.';
// What is in a folder chosen: { line, ready }, its clips counted; or { line, fault } with why cut0 does not
// read it. Nothing is read in by this.
export async function lookIn(api, folder, project = null) {
  try {
    const a = await api.post('/api/owner/count-folder', { folder, ...(project ? { project } : {}) });
    const line = foundIn(a);
    return { line: line && line[0].toUpperCase() + line.slice(1), ready: a.clips > 0 || !!a.more };
  } catch (e) {
    if (!(e instanceof Refused) || e.gone) throw e;
    const isShut = shut(e.problems);
    return { line: e.problems.some((p) => p?.code === 'in-film') ? IN_FILM : saidOf(e.line), fault: true, ready: false, ...(isShut ? { shut: true } : {}) };
  }
}
// The question before a folder is taken out of the film, from what it would do (/api/owner/leaving).
export function leavingWords({ name, clips, stay, shared }) {
  const all = clips + shared;
  const gone = clips - stay;
  const its = all === 1 ? 'Its clip' : `Its ${all} clips`;
  const used = stay === 1 ? 'is used in a version and stays' : 'are used in versions and stay';
  const what = gone === all && all ? `${its} ${all === 1 ? 'leaves' : 'leave'} the film.`
    : gone ? `${gone} of its ${all} clips ${gone === 1 ? 'leaves' : 'leave'} the film.${stay ? ` ${stay} ${used}.` : ''}`
      : stay === all && all ? `${its} ${used}.`
        : shared && !stay ? `${all === 1 ? 'Its clip is' : 'Its clips are'} in another folder of the film and ${all === 1 ? 'stays' : 'stay'}.` : 'No clip leaves the film.';
  return [`Take ${name} out?`, what, 'The files stay where they are.'].join(' ');
}
// cut0's reason as a sentence of its own, without the word it puts before it.
export const saidOf = (line) => { const t = String(line ?? '').replace(/^Refused: /, ''); return t && t[0].toUpperCase() + t.slice(1); };
