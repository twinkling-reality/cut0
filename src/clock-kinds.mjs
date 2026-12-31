// What was found or said of the clocks of the cameras, as the log and its views have it (clock-said.mjs reads it).
export const CLOCK_KINDS = Object.freeze({ owner: ['clock'], agent: ['clock'], daemon: ['clock'] });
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
export const clockStore = ({ tx, append }) => ({ addClockAct: (env, project, p) => tx(() => append({ ...env, project, ref: project, class: 'D' }, 'clock', p)) });
