// A made-up program in place of osascript for the window that asks whether a browser may sign in, so that no
// test opens a real one. It writes what it was started with into the folder it is given, then stands there
// like a window until a file `answer` is in that folder, and does what it says: "Allow", "late" or any other
// word is printed as osascript prints it; "cancel" ends as the person's Cancel does; "none" as with nobody
// at the screen.
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
fs.appendFileSync(path.join(dir, 'started'), `${JSON.stringify({ pid: process.pid, args: process.argv.slice(3) })}\n`);
const look = () => {
  let a;
  try { a = fs.readFileSync(path.join(dir, 'answer'), 'utf8'); } catch { return setTimeout(look, 20); }
  if (a === 'cancel' || a === 'none') { process.stderr.write(`120:240: execution error: ${a === 'cancel' ? 'User canceled. (-128)' : 'No user interaction allowed. (-1713)'}\n`); process.exitCode = 1; } else process.stdout.write(`${a}\n`);
};
look();
