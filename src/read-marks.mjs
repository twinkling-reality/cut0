// What cut0 follows (work folders, chats, Final Cut backups) is read from where it stopped the last
// time, and where that was is kept in a file of the data folder, beside the database. A database put
// back from a backup, or one from elsewhere, does not hold what such a file says was taken in.
//
// So the two are bound: each write of the file puts a new random mark in the database first, then in
// the file. A file is believed only with the newest mark of the database, or the one before it (cut0
// stopped between the two writes; the file is then older than the database, and nothing that is read
// twice is kept twice). With any other mark, or none, its reader begins again.
import crypto from 'node:crypto';

const TABLE = 'CREATE TABLE IF NOT EXISTS read_marks (name TEXT PRIMARY KEY, mark TEXT NOT NULL, before TEXT)';

export function marksOf(db, name) {
  // The mark of the file that is on the disk now, when it fits this database.
  let held = null;
  return {
    fits(mark) {
      let row = null;
      try { row = db.prepare('SELECT mark, before FROM read_marks WHERE name = ?').get(name); } catch { /* none was made yet */ }
      held = typeof mark === 'string' && mark && (row?.mark === mark || row?.before === mark) ? mark : null;
      return held !== null;
    },
    // Write the file: put(mark) writes it with this mark in it.
    write(put) {
      const mark = crypto.randomBytes(12).toString('hex');
      db.exec(TABLE);
      db.prepare('INSERT INTO read_marks (name, mark, before) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET mark = excluded.mark, before = excluded.before').run(name, mark, held);
      put(mark);
      held = mark;
    },
  };
}
