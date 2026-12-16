// A guard for cut0's own Chrome: node listen-guard.mjs [--pipe] <max s> <profile dir> -- <chrome> <args...>
// The daemon starts it as the leader of a process group of its own, and it starts Chrome in that
// same group, so a signal to the daemon's group (the terminal closed, Ctrl-C, a kill of the group)
// reaches neither. With --pipe, Chrome gets the guard's fds 3 and 4, the daemon's ends of the DevTools pipe,
// and the guard closes its own copies: when the daemon is gone, Chrome reads the end of the pipe
// and quits, even if the guard is gone too. The guard prints {"pid"} (Chrome's) on stdout, and
// ends the group's other processes (SIGTERM, then SIGKILL after 2 s) and removes the profile
// folder when its stdin ends (the daemon stopped or died), when <max s> have passed, on SIGTERM,
// or when Chrome exits on its own. SIGHUP and SIGINT do not end it.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';

const argv = process.argv.slice(2);
const pipe = argv[0] === '--pipe';
const [maxS, profile, sep, cmd, ...args] = pipe ? argv.slice(1) : argv;
if (sep !== '--' || !cmd || !(Number(maxS) > 0)) { process.stderr.write('usage: listen-guard.mjs [--pipe] <max s> <profile dir> -- <cmd> <args...>\n'); process.exit(2); }
process.on('SIGHUP', () => {});
process.on('SIGINT', () => {});
const groups = () => (spawnSync('/bin/ps', ['-A', '-o', 'pid=,pgid=']).stdout?.toString() ?? '').split('\n').map((l) => l.trim().split(/\s+/).map(Number));
// A guard that does not lead its group (started by hand) puts Chrome in a group of Chrome's own.
const leader = groups().some(([p, g]) => p === process.pid && g === process.pid);
const child = spawn(cmd, args, { detached: !leader, stdio: ['ignore', 'ignore', 'ignore', ...(pipe ? [3, 4] : [])] });
if (pipe) { fs.closeSync(3); fs.closeSync(4); }
const pgid = leader ? process.pid : child.pid;
// The other processes of Chrome's group: Chrome and its helpers.
const others = () => groups().filter(([p, g]) => g === pgid && p !== process.pid).map(([p]) => p);
const signalOthers = (sig) => { for (const p of others()) { try { process.kill(p, sig); } catch { /* gone */ } } };
process.stdout.write(`${JSON.stringify({ pid: child.pid })}\n`);
let ending = false;
const clean = () => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ } };
const finish = () => { signalOthers('SIGKILL'); clean(); process.exit(0); };
function end() {
  if (ending) return;
  ending = true;
  if (child.exitCode !== null || child.signalCode !== null) finish();
  signalOthers('SIGTERM');
  setTimeout(finish, 2000).unref();
}
child.on('exit', finish);
process.stdin.on('end', end);
process.stdin.on('error', end);
process.stdin.resume();
process.on('SIGTERM', end);
setTimeout(end, Number(maxS) * 1000).unref();
