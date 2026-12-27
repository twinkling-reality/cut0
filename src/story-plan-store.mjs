// Append-only SQLite view schema and projector for Story & Songs plans (zero circular imports).
export const STORY_PLAN_KINDS = Object.freeze({ owner: ['story_plan'], agent: ['story_plan'] });
export const STORY_PLAN_VIEWS = `
CREATE TABLE IF NOT EXISTS story_plans (
  project TEXT PRIMARY KEY,
  event INTEGER NOT NULL,
  time TEXT NOT NULL,
  author TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  status TEXT NOT NULL,
  class TEXT NOT NULL,
  premise TEXT NOT NULL,
  parts_json TEXT NOT NULL,
  songs_json TEXT NOT NULL
);
`;
export const STORY_PLAN_TABLES = ['story_plans'];

export function applyStoryPlan(db, ev, p) {
  if (ev.kind !== 'story_plan' || !ev.project) return;
  const status = ev.actor_type === 'owner' ? 'confirmed' : 'proposed';
  // The owner took every line out again: there is no plan.
  if (status === 'confirmed' && !p.premise && !p.parts?.length && !p.songs?.length) { db.prepare('DELETE FROM story_plans WHERE project = ?').run(ev.project); return; }
  db.prepare(`
    INSERT OR REPLACE INTO story_plans
      (project, event, time, author, actor_type, status, class, premise, parts_json, songs_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    ev.project,
    ev.id,
    ev.time,
    ev.actor,
    ev.actor_type,
    status,
    ev.class,
    String(p.premise ?? ''),
    JSON.stringify(Array.isArray(p.parts) ? p.parts : []),
    JSON.stringify(Array.isArray(p.songs) ? p.songs : []),
  );
}

// The names of the parts in the order the plan has them; none where there is no plan.
export function plannedOrder(db, project) {
  const row = db.prepare('SELECT parts_json FROM story_plans WHERE project = ?').get(project);
  try { return row ? JSON.parse(row.parts_json).map((p) => p.name).filter((x) => typeof x === 'string') : []; } catch { return []; }
}
