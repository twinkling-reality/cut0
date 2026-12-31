// What the model on this Mac said two moments are to each other (link-words.mjs), by the words it was told of them. Nothing of it is in
// the log: it is asked again where it is lost.
import crypto from 'node:crypto';

export const VERDICTS = Object.freeze(['cause', 'joke', 'answer', 'back', 'none']);
const ready = new WeakSet(); const kept = new WeakMap(); const turns = new WeakMap();
// Tables of what is worked out. A program beside cut0 that may only read (cut0 kit) has empty ones of its own where cut0 has made none yet.
export const madeTables = ({ db, readOnly }, sql) => {
  const there = readOnly && sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g).every(([, name]) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  if (!there) db.exec(readOnly ? sql.replaceAll('CREATE TABLE', 'CREATE TEMP TABLE') : sql);
};
const TABLE = 'CREATE TABLE IF NOT EXISTS link_verdicts (project TEXT NOT NULL, pair TEXT NOT NULL, verdict TEXT NOT NULL, PRIMARY KEY (project, pair)) WITHOUT ROWID';
const table = (store) => { const { db } = store; if (!ready.has(db)) { madeTables(store, TABLE); ready.add(db); } return db; };
export const pairKey = (a, b) => crypto.hash('sha256', `${a}\n${b}`, 'hex').slice(0, 24);
// How often something was written, for what is made from it.
export const verdictTurn = (store) => turns.get(store) ?? 0;
export function judgedIn(store, project) {
  const key = `${project} ${verdictTurn(store)}`; const was = kept.get(store); if (was?.key === key) return was.value;
  const value = new Map(table(store).prepare('SELECT pair, verdict FROM link_verdicts WHERE project = ?').all(project).map((r) => [r.pair, JSON.parse(r.verdict)])); kept.set(store, { key, value }); return value;
}
export function wroteVerdict(store, project, pair, verdict) {
  table(store).prepare('INSERT INTO link_verdicts (project, pair, verdict) VALUES (?, ?, ?) ON CONFLICT (project, pair) DO UPDATE SET verdict = excluded.verdict').run(project, pair, JSON.stringify(verdict)); turns.set(store, verdictTurn(store) + 1);
}
