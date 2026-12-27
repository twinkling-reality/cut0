// The process that makes a backup (backup.mjs, backupsApart): copying a long log and reading all of it takes
// minutes, and whoever does it answers nobody meanwhile. It is handed the key over the line between the two and
// says what came of it there; it only reads the log. Then it packs what is in the folder (tidyBackups). It ends then,
// or with cut0. Of one that ends before that, the next backup takes away what was left.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupNow, tidyBackups } from './backup.mjs';
import { chainBreak, openToRead } from './log-check.mjs';

try { os.setPriority(10); } catch { /* not allowed */ }
process.on('message', async ({ file, dir, key, now, ...o }) => {
  let db = null;
  let said;
  try {
    db = openToRead(file);
    const how = { ...o, now: new Date(now), whole: key ? (f) => chainBreak(f, Buffer.from(key, 'hex')) : undefined };
    const made = backupNow(db, dir, how);
    db.close();
    db = null;
    // The backup is made: that something could not be packed (no room) is said beside it.
    try {
      const tidy = await tidyBackups(dir, made.name, { ...how, alone: !!o.hand });
      made.name = tidy.packed.find((f) => f === `${made.name}.zst`) ?? made.name;
      made.bytes = fs.statSync(path.join(dir, made.name)).size;
      made.pruned.push(...tidy.pruned);
    } catch (e) { made.untidy = e.message; }
    said = { made };
  } catch (e) { said = { failed: { message: e.message, code: e.code, errcode: e.errcode, errno: e.errno } }; } finally { db?.close(); }
  process.send(said, () => process.exit(0));
});
process.on('disconnect', () => process.exit(0));
process.send('awake');
