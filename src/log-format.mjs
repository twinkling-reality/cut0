// What the events of a log mean, as a number, and how a cut0 that cannot read them is told.
//
// Format 1 is every log from before there was a number, and is written nowhere. Format 2 is a log with
// an event that a cut0 of format 1 knows the kind of and would read wrongly (formatOf says which).
// The number goes into the log right before the first such event, not at the first start of a newer
// cut0: until then an older one reads all of the log, so whoever updates can still go back.
//
// A cut0 that knows about formats looks for the number before it opens a log, and says that a newer one
// wrote it (newerLog, log-check.mjs). One from before that reads no number: it stopped in the middle
// of such a log with an error of its own. So the words for it stand where it looks, whatever it is
// asked: the table it kept comments in is called post_comments now, and from format 2 on its old name
// is a view of a column that is not there. SQLite then says "no such column:" and the name, and the
// name is the sentence. Nothing here ever reads that view; whatever goes over all views steps around it.
import { KEPT, LOCKED } from './learning.mjs';
import { VERSION, DAEMON } from './refusal.mjs';

// Raise it when a kind of event that older versions know comes to mean something they would read
// wrongly, and say in formatOf which events those are. A new kind needs no raise: an older cut0 sees
// that it does not know it.
export const LOG_FORMAT = 2;

// The format a log needs to hold this event.
export function formatOf(kind, by, p) {
  // An ask taken back has no words of its own, and one for a shot stays open until the shot plays.
  if (kind === 'agent_ask') return p?.take_back || p?.shot_back ? 2 : 1;
  // cut0 itself closes an ask for a shot, in the name of the one whose version plays it.
  if (kind === 'agent_ask_reply') return by === 'daemon' ? 2 : 1;
  // What the owner keeps is no rule to measure, and a drop taken back names no measure.
  if (kind === 'check') return p?.take_back || p?.measure === KEPT || p?.measure === LOCKED ? 2 : 1;
  return 1;
}

const WORDS = 'cut0 will not start. A newer cut0 wrote this log, and this older one cannot read all of it. The log is as it was. '
  + 'Update this clone (git pull) and start cut0 again. To go back to this older one, put back the backup from before the update with the newer one first: '
  + 'its page docs/how-to/update.md says how.';
// While that view is there SQLite refuses to rename any table or column of the database, and to drop a
// column ("error in view comments"), whichever table it is. Whoever adds such a change to ensureSchema
// takes the view away first (DROP VIEW IF EXISTS comments); the same start puts it back. Adding a
// column, a table or an index, dropping a table, VACUUM, VACUUM INTO and the checks all work with it.
const tellOlder = (db) => db.exec(`CREATE VIEW IF NOT EXISTS comments AS SELECT [${WORDS}]`);

// The newest format noted in a log: { format, version }, or null.
export function notedFormat(db) {
  try {
    const p = JSON.parse(db.prepare("SELECT payload FROM events WHERE kind = 'log_format' ORDER BY id DESC LIMIT 1").get().payload);
    return Number.isInteger(p.format) ? { format: p.format, version: typeof p.version === 'string' ? p.version : null } : null;
  } catch { return null; }
}

// Note the format in the log when it is later than what the log says. append is the store's own, inside
// the write that needs it, so both are in the log or neither is.
export function noteFormat(db, append, { format = LOG_FORMAT, version = VERSION } = {}) {
  if (format <= 1) return;
  tellOlder(db);
  if (!(notedFormat(db)?.format >= format)) append({ ...DAEMON, class: 'N' }, 'log_format', { format, version });
}

// At a start: a log that holds such an event and does not say so, from a cut0 that wrote them before
// the number was raised. Every one of them follows something the owner did, so only that is looked at.
// And a new chain (new-chain.mjs), which nothing may stand before: an older cut0 finds it broken.
export function noteFormatAtStart(store) {
  const noted = notedFormat(store.db)?.format ?? 1;
  if (noted >= LOG_FORMAT && store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = 'comments'").get()) return;
  let format = noted;
  if (format < 2 && store.db.prepare("SELECT 1 FROM events WHERE kind = 'chain' LIMIT 1").get()) format = 2;
  if (format < LOG_FORMAT) {
    for (const e of store.db.prepare("SELECT kind, payload FROM events WHERE actor_type = 'owner' AND kind IN ('agent_ask', 'check')").iterate()) {
      format = Math.max(format, formatOf(e.kind, 'owner', JSON.parse(e.payload)));
      if (format >= LOG_FORMAT) break;
    }
  }
  if (format > 1) store.atomic(() => noteFormat(store.db, (env, kind, payload) => store.appendEvents([{ env, kind, payload }]), { format }));
}
