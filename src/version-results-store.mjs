// The kept results of measuring versions against the owner's standing rules (version-results.mjs):
// one event version_result per state of a version, written by the daemon, and its view table.
// Zero circular imports: depends on nothing.

export const VERSION_RESULT_KINDS = Object.freeze({ daemon: ['version_result'] });

export const VERSION_RESULT_VIEWS = `
CREATE TABLE IF NOT EXISTS version_results (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL,
  branch TEXT NOT NULL, state TEXT NOT NULL, rule_count INTEGER NOT NULL, breaks INTEGER NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS version_results_branch ON version_results (project, branch, state);
CREATE INDEX IF NOT EXISTS version_results_project ON version_results (project, event);
`;

export const VERSION_RESULT_TABLES = ['version_results'];

export function applyVersionResults(db, ev, p) {
  if (ev.kind !== 'version_result') return false;
  db.prepare('INSERT INTO version_results (id, event, time, project, branch, state, rule_count, breaks, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(ev.ref, ev.id, ev.time, ev.project, p.branch, p.state, p.rule_count ?? 0, p.breaks ?? 0, JSON.stringify(p));
  return true;
}
