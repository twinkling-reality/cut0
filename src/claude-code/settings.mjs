// The owner's switches for the Claude Code connector, as owner events of kind "connector" (written
// through /api/owner/begin and finish, like every owner action, and read back from the log):
//
//   { op: 'connector', source: 'claude-code', folder: '<folder>', on: true, project: 'demo' }
//       read the sessions in ~/.claude/projects/<folder> (or turn that off). project is optional:
//       the cut0 project its calls are filed under.
//   { op: 'connector', source: 'claude-code', session: '<session id>', full_text: true }
//       keep file contents, prompts and outputs of one session as text (still with secrets and
//       paths taken out), not as sizes and hashes.
//
// Every folder is off until the owner turns it on, and full text is off for every session.
import { Refusal, checkProjectId } from '../refusal.mjs';

export const SOURCE = 'claude-code';
// A folder's name under the projects folder: one name, never a path.
export const FOLDER = /^(?!\.{1,2}$)[^/\\\0]{1,255}$/;
export const SESSION = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

export function validateConnector(input) {
  const bad = (field, fix) => { throw new Refusal({ field, fix }); };
  const allowed = new Set(['source', 'folder', 'on', 'project', 'session', 'full_text']);
  for (const k of Object.keys(input ?? {})) if (!allowed.has(k)) bad(k, `a connector action takes source, and folder with on (and project), or session with full_text; not ${k}.`);
  const source = input.source ?? SOURCE;
  if (source !== SOURCE) bad('source', `source is "${SOURCE}".`);
  if ((input.folder === undefined) === (input.session === undefined)) bad('folder', 'name one folder (with on) or one session (with full_text).');
  if (input.folder !== undefined) {
    if (typeof input.folder !== 'string' || !FOLDER.test(input.folder) || input.folder.startsWith('.')) bad('folder', 'folder is the name of one folder in the Claude Code projects folder, not a path.');
    if (typeof input.on !== 'boolean') bad('on', 'on is true (read this folder\'s sessions) or false (stop).');
    if (input.full_text !== undefined) bad('full_text', 'full text is turned on per session: send session and full_text.');
    if (input.project !== undefined) checkProjectId(input.project, 'project');
    return { source, folder: input.folder, on: input.on, ...(input.project !== undefined ? { project: input.project } : {}) };
  }
  if (typeof input.session !== 'string' || !SESSION.test(input.session)) bad('session', 'session is a Claude Code session id.');
  if (typeof input.full_text !== 'boolean') bad('full_text', 'full_text is true or false.');
  if (input.on !== undefined || input.project !== undefined) bad(input.on !== undefined ? 'on' : 'project', 'a session takes full_text only.');
  return { source, session: input.session, full_text: input.full_text };
}

// The switches as the log says, from the owner's connector events after `into.last`. Each folder:
// whether it is on, its project, when it was first turned on (since), when it was last turned off
// (off), and the times it was off before it was turned on again (gaps, [from, to)). Off means off:
// what a transcript says it wrote in a gap is never read into the log.
export function readSwitches(db, into = { folders: new Map(), sessions: new Map(), last: 0 }) {
  const rows = db.prepare("SELECT id, time, project, payload FROM events WHERE id > ? AND kind = 'connector' AND actor_type = 'owner' ORDER BY id").all(into.last);
  for (const r of rows) {
    into.last = r.id;
    let p;
    try { p = JSON.parse(r.payload); } catch { continue; }
    if (p.source !== SOURCE) continue;
    if (typeof p.folder === 'string') {
      const prev = into.folders.get(p.folder);
      const gaps = [...(prev?.gaps ?? [])];
      let since = prev?.since ?? null;
      let off = prev?.off ?? null;
      if (p.on === true) {
        if (since === null) since = r.time;
        else if (prev && !prev.on && off) gaps.push({ from: off, to: r.time });
        off = null;
      } else if (prev?.on) off = r.time;
      into.folders.set(p.folder, { on: p.on === true, project: p.on === true ? p.project ?? null : prev?.project ?? null, since, off, gaps, event: r.id });
    } else if (typeof p.session === 'string') into.sessions.set(p.session, { full_text: p.full_text === true, since: r.time, event: r.id });
  }
  return into;
}

// Whether a time falls while the folder was off.
export const whileOff = (folder, time) => typeof time === 'string' && (folder?.gaps ?? []).some((g) => time >= g.from && time < g.to);
