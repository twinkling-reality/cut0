// Loaded before cut0 (node --import): its log is taken for a large one, so that a second process has the
// port while it is opened (src/starting-page.mjs), and opening it takes LONG_MS, in which this process
// does nothing else. The look for what a newer cut0 wrote takes LOOK_MS, and LOOK_DONE is a file made after it.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const stat = fs.statSync;
fs.statSync = Object.assign(function statSync(...args) {
  const st = Reflect.apply(stat, this, args);
  if (st && typeof st.size === 'number' && String(args[0]).endsWith('/cut0.db')) st.size += 2 ** 30;
  return st;
}, stat);
syncBuiltinESMExports();

const busy = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(ms));
const { exec, prepare } = DatabaseSync.prototype;
let held = false;
DatabaseSync.prototype.exec = function (sql) {
  if (!held && this.location?.()?.endsWith('/cut0.db')) { held = true; busy(process.env.LONG_MS ?? 300); }
  return Reflect.apply(exec, this, [sql]);
};
if (process.env.LOOK_MS) {
  DatabaseSync.prototype.prepare = function (sql, ...more) {
    if (/kind NOT IN \(/.test(sql)) { busy(process.env.LOOK_MS); fs.writeFileSync(process.env.LOOK_DONE, ''); }
    return Reflect.apply(prepare, this, [sql, ...more]);
  };
}
