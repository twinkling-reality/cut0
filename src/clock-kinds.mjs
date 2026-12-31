// What was found or said of the clocks of the cameras, as the log and its views have it (clock-said.mjs reads it).
export const CLOCK_KINDS = Object.freeze({ owner: ['clock'], agent: [], daemon: ['clock'] });
export const CLOCK_VIEWS = `
CREATE TABLE IF NOT EXISTS clock_acts (
  event INTEGER PRIMARY KEY,
  project TEXT NOT NULL,
  time TEXT NOT NULL,
  author TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  act TEXT NOT NULL,
  camera TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS clock_acts_project ON clock_acts (project, event);
`;
export const CLOCK_TABLES = ['clock_acts'];
export function applyClock(db, ev, p) {
  if (!ev.project) return; const { act, camera = null, request, ...data } = p; void request;
  db.prepare('INSERT INTO main.clock_acts (event, project, time, author, actor_type, act, camera, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(ev.id, ev.project, ev.time, ev.actor, ev.actor_type, act, camera, JSON.stringify(data));
}
// What a chat knows of when a clip was filmed is a label of the kind `clock` on it, and a question to the person (clock-hand.mjs):
// value is { filmed: "2024-06-02T14:05:10" }, the time on the wall where it was, or { same: { asset, at_s } }, the second of another clip that
// is the first second of the label. Anything else is refused with how it is written.
export const CLOCK_FACT = 'clock'; export const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;
export const wallTime = (t) => typeof t === 'string' && WALL.test(t) && Number.isFinite(Date.parse(`${t}Z`));
export function clockFix(kind, value, asset, inFilm) {
  if (kind.toLowerCase() !== CLOCK_FACT) return null; const { filmed, same } = value ?? {};
  if ((filmed === undefined) !== (same === undefined) && (filmed === undefined ? inFilm(same?.asset) && same.asset !== asset && Number.isFinite(same.at_s) && same.at_s >= 0 : wallTime(filmed))) return null;
  return 'for the kind clock, value says when this was filmed: {"filmed": "2024-06-02T14:05:10"}, the time on the wall there, or {"same": {"asset": "<another clip>", "at_s": 12.4}}, the same moment in a clip of another camera whose time is right.';
}
export const clockStore = ({ tx, append }) => ({ addClockAct: (env, project, p) => tx(() => append({ ...env, project, ref: project, class: 'D' }, 'clock', p)) });
