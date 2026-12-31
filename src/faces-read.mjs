// Up to which of the faces that were read the people of a film are grouped. To group them takes seconds in a film of some thousand clips, and the
// readers of faces bring another clip every few seconds for hours. So while they are at a large film what they bring is taken together, every ten
// minutes and once they are through. What the person says of somebody, and what is held back, is no face that was read: it counts at once.
const EVERY_MS = 600000; const LARGE = 150;
const FACES = "name IN ('vision.faces', 'vision.faces_reid')";
const films = new WeakMap(); const asks = new WeakMap();

function asksOf(db) {
  let q = asks.get(db);
  if (!q) {
    asks.set(db, (q = {
      newest: db.prepare(`SELECT COALESCE(MAX(event), 0) AS e FROM observations WHERE project = ? AND ${FACES}`),
      clips: db.prepare('SELECT count(DISTINCT asset) AS n FROM asset_paths WHERE project = ?'),
      reading: db.prepare("SELECT 1 FROM main.jobs WHERE project = ? AND kind IN ('faces', 'faces-reid') AND status IN ('queued', 'running') LIMIT 1"),
    }));
  }
  return q;
}
const ofDb = (db) => { let of = films.get(db); if (!of) films.set(db, (of = new Map())); return of; };

// The event of the last face that counts.
export function facesUpTo(store, project, now = Date.now()) {
  const { db } = store; const q = asksOf(db); const { e } = q.newest.get(project); const of = ofDb(db); const was = of.get(project);
  if (was && was.e < e && now - was.at < EVERY_MS && q.reading.get(project) && q.clips.get(project).n >= LARGE) return was.e;
  if (was?.e !== e) of.set(project, { e, at: now });
  return e;
}
// After a start: what was put down of the film (kept-over.mjs) has them up to this one.
export function facesWere(store, project, e, now = Date.now()) { if (Number.isInteger(e) && e > 0) ofDb(store.db).set(project, { e, at: now }); }

// Newest and how many of the records of these names, the faces among them up to the one that counts: for the marks that say whether to read anew.
export const facesAnd = (names) => `SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM observations WHERE project = ?1 AND (name IN (${names.map((n) => `'${n}'`).join(', ')}) OR (${FACES} AND event <= ?2))`;
