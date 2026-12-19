// A made-up program in place of osascript, so that no test opens a real window. It writes what it was
// started with beside the answer file, then does what that file says:
//   { "folder": "/…" }   prints it as macOS prints a folder chosen: with a slash and a new line at its end
//   { "error": -128 }    the person cancelled; any other number: no window could be opened
//   { "wait": true }     the window stays open until this program is stopped
const fs = require('node:fs');
const file = process.argv[2];
const a = JSON.parse(fs.readFileSync(file, 'utf8'));
fs.appendFileSync(`${file}.started`, `${JSON.stringify({ pid: process.pid, args: process.argv.slice(3), env: Object.keys(process.env) })}\n`);
if (a.wait) setInterval(() => {}, 1000);
else if (a.error) { process.stderr.write(`0:11: execution error: ${a.error === -128 ? 'User canceled.' : 'No user interaction allowed.'} (${a.error})\n`); process.exitCode = 1; }
else process.stdout.write(`${a.folder}/\n`);
