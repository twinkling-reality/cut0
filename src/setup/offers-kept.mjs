// Where the questions an agent puts to the person are kept beside the log, and what they said no to: one table and one
// row of ids for all of them, whether about a folder (offers.mjs) or about the films themselves (film-changes.mjs).
import path from 'node:path';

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
// The footage the person left off when they said yes in this folder, or in one above it, and which the film has not got since:
// { clips, stills, sounds, folders } with the names of its folders, or null.
export function leftOff(store, folder) {
  if (!store.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'setup_offers'").get()) return null;
  for (let at = folder; ; at = path.dirname(at)) {
    const row = store.db.prepare("SELECT project, offer, answer FROM setup_offers WHERE folder = ? AND state = 'yes' ORDER BY n DESC LIMIT 1").get(at);
    if (!row) { if (at === path.dirname(at)) return null; continue; }
    const { take = [] } = JSON.parse(row.answer ?? '{}'); const has = store.folders(row.project).map((x) => x.path);
    const off = (JSON.parse(row.offer).footage ?? []).filter((f, i) => !take.includes(`footage:${i}`) && !f.folders.every((d) => has.some((h) => d === h || d.startsWith(`${h}/`))));
    const of = (k) => off.reduce((n, f) => n + (f[k] ?? 0), 0);
    return off.length ? { clips: of('clips'), stills: of('stills'), sounds: of('sounds'), folders: off.flatMap((f) => f.folders.map((d) => path.basename(d))) } : null;
  }
}
