// Swaps a folder with a link to another folder and back, as fast as it can, for the given milliseconds.
// Arguments: <folder> <link target> <ms>.
import fs from 'node:fs';

const [dir, target, ms] = process.argv.slice(2);
const keep = `${dir}.real`;
const end = Date.now() + Number(ms ?? 2000);
let n = 0;
while (Date.now() < end) {
  fs.renameSync(dir, keep);
  fs.symlinkSync(target, dir);
  fs.unlinkSync(dir);
  fs.renameSync(keep, dir);
  n++;
}
console.log(`swaps: ${n}`);
