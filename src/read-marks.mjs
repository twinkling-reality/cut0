// What cut0 follows (work folders, chats, Final Cut backups) is read from where it stopped the last
// time, and where that was is kept in a file of the data folder, beside the database. A database put
// back from a backup, or one from elsewhere, does not hold what such a file says was taken in.
//
// So the two are bound: each write of the file puts a new random mark in the database first, then in
// the file. A file is believed only with the newest mark of the database, or the one before it (cut0
// stopped between the two writes; the file is then older than the database, and nothing that is read
// twice is kept twice). With any other mark, or none, its reader begins again.
//
// A cut0 from before the marks carries them along in the file without writing one in the database, so
// after it a mark says nothing. The file therefore holds a sum of all the rest of it too (signed),
// which that cut0 does not make again: a file that does not add up was written by one (whole).
import crypto from 'node:crypto';

const TABLE = 'CREATE TABLE IF NOT EXISTS read_marks (name TEXT PRIMARY KEY, mark TEXT NOT NULL, before TEXT)';
const sumOf = (o) => crypto.hash('sha256', JSON.stringify(o), 'hex');

export const signed = ({ sum: _, ...o }) => ({ ...o, sum: sumOf(o) });
// The same as text, written once.
export function signedText({ sum: _, ...o }) {
  const text = JSON.stringify(o);
  return `${text.slice(0, -1)},"sum":"${crypto.hash('sha256', text, 'hex')}"}`;
}
export function whole(o) {
  if (!o || typeof o !== 'object' || typeof o.sum !== 'string') return false;
  const { sum, ...rest } = o;
  return sumOf(rest) === sum;
}

export function marksOf(db, name) {
  // The mark of the file that is on the disk now, when it fits this database.
  let held = null;
  return {
    // Whether a file with this mark is of this database. Ask whole() of the file first.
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
