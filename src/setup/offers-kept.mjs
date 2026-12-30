// Where the questions an agent puts to the person are kept beside the log, and what they said no to: one table and one
// row of ids for all of them, whether about a folder (offers.mjs) or about the films themselves (film-changes.mjs).
const ready = new WeakSet();
export function ensureOffers(db) {
  if (ready.has(db)) return;
  db.exec(`
CREATE TABLE IF NOT EXISTS setup_offers (n INTEGER PRIMARY KEY, state TEXT NOT NULL, project TEXT NOT NULL, title TEXT, folder TEXT NOT NULL, offer TEXT NOT NULL, time TEXT NOT NULL, answered TEXT, answer TEXT);
CREATE INDEX IF NOT EXISTS setup_offers_folder ON setup_offers (folder);`);
  ready.add(db);
}
// When the person said no to a thing, and to nothing of it yes since; null when they did not.
const answers = new WeakMap();
export function refusedIn(db, name) {
  if (!answers.has(db)) answers.set(db, db.prepare("SELECT * FROM setup_offers WHERE state <> 'waiting' ORDER BY answered DESC LIMIT 500"));
  for (const row of answers.get(db).all()) {
    const a = JSON.parse(row.answer ?? '{}');
    if (a.took?.includes(name)) return null;
    if (a.left?.includes(name)) return row.answered;
  }
  return null;
}
