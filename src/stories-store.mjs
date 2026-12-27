// The stories a film could be told by, as the log keeps them (no import of cut0's own: store-schema.mjs reads this first).
// One kind of event, story_way, its ref the story's id:
//
//   offer     an agent's: { batch, name, does, costs, from, moments, against }
//   answer    an agent's words on a story: { text }
//   withdraw  an agent takes back one of its own
//   begin     the person's, from nothing: { name, moments }
//   change    the person's: { step }, and with the first one the story it makes: { name, does, costs, from, moments }
//   undo      the person takes back their last step: { step: the event of it }, or a story they began: {}
//   choose    the person's: this is the story; with none: true, no longer
//
// A change is kept as a step on what the story was before, so that each can be taken back and nothing is written over
// (stories.mjs works out what a story is after its steps). What the person said to an agent, and it passed on, is by
// "relayed", with the agent as `through`.
export const STORY_WAY_KINDS = Object.freeze({ owner: ['story_way'], agent: ['story_way'], relayed: ['story_way'] });
export const STORY_WAY_TABLES = ['story_ways', 'story_choices'];
export const STORY_WAY_VIEWS = `
CREATE TABLE IF NOT EXISTS story_ways (
  project TEXT NOT NULL, id TEXT NOT NULL, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, actor_type TEXT NOT NULL,
  through TEXT, class TEXT NOT NULL, batch INTEGER, from_story TEXT, name TEXT NOT NULL, does TEXT NOT NULL, costs TEXT NOT NULL,
  moments TEXT NOT NULL, against TEXT NOT NULL, steps TEXT NOT NULL, answers TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY (project, id)
);
CREATE INDEX IF NOT EXISTS story_ways_event ON story_ways (project, event);
CREATE TABLE IF NOT EXISTS story_choices (
  project TEXT PRIMARY KEY, story TEXT NOT NULL, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, actor_type TEXT NOT NULL, through TEXT
);
`;

const list = (s) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch { return []; } };

export function applyStoryWay(db, ev, p) {
  if (ev.kind !== 'story_way' || !ev.project || typeof ev.ref !== 'string') return;
  const by = { event: ev.id, time: ev.time, by: ev.actor, class: ev.class, ...(p.relayed_by ? { through: p.relayed_by } : {}) };
  const set = (col, v) => db.prepare(`UPDATE story_ways SET ${col} = ? WHERE project = ? AND id = ?`).run(JSON.stringify(v), ev.project, ev.ref);
  if (Array.isArray(p.moments)) {
    db.prepare(`INSERT OR REPLACE INTO story_ways (project, id, event, time, author, actor_type, through, class, batch, from_story, name, does, costs, moments, against, steps, answers, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'standing')`).run(
      ev.project, ev.ref, ev.id, ev.time, ev.actor, ev.actor_type, p.relayed_by ?? null, ev.class,
      p.batch ?? null, p.from ?? null, String(p.name ?? ''), String(p.does ?? ''), String(p.costs ?? ''), JSON.stringify(p.moments), JSON.stringify(p.against ?? []), JSON.stringify(p.step ? [{ ...p.step, ...by }] : []),
    );
    return;
  }
  const was = db.prepare('SELECT steps, answers, from_story FROM story_ways WHERE project = ? AND id = ?').get(ev.project, ev.ref);
  if (!was) return;
  if (p.action === 'change') set('steps', [...list(was.steps), { ...p.step, ...by }]);
  else if (p.action === 'undo') {
    const steps = list(was.steps).filter((s) => s.event !== p.step);
    set('steps', steps);
    // With its last step gone it is what it was made from, which stands beside it.
    if (p.step === undefined || (!steps.length && was.from_story)) gone(db, ev);
  } else if (p.action === 'answer') set('answers', [...list(was.answers), { ...by, text: String(p.text ?? '') }]);
  else if (p.action === 'withdraw') gone(db, ev);
  else if (p.action === 'choose') {
    if (p.none) db.prepare('DELETE FROM story_choices WHERE project = ?').run(ev.project);
    else db.prepare('INSERT OR REPLACE INTO story_choices (project, story, event, time, author, actor_type, through) VALUES (?, ?, ?, ?, ?, ?, ?)').run(ev.project, ev.ref, ev.id, ev.time, ev.actor, ev.actor_type, p.relayed_by ?? null);
  }
}
function gone(db, ev) {
  db.prepare("UPDATE story_ways SET status = 'gone' WHERE project = ? AND id = ?").run(ev.project, ev.ref);
  db.prepare('DELETE FROM story_choices WHERE project = ? AND story = ?').run(ev.project, ev.ref);
}
