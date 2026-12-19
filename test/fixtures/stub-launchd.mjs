import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const [dir, what, ...rest] = process.argv.slice(2);
const pidFile = path.join(dir, 'pid');
const alive = () => { try { const pid = Number(fs.readFileSync(pidFile, 'utf8')); process.kill(pid, 0); return pid; } catch { return null; } };
const fail = (code, line) => { console.error(line); process.exit(code); };
fs.appendFileSync(path.join(dir, 'calls.jsonl'), `${JSON.stringify([what, ...rest])}\n`);

if (what === 'print') {
  const pid = alive();
  if (!pid) fail(113, 'Could not find the service in the domain.');
  console.log(`${rest[0]} = {\n\tactive count = 1\n\tstate = running\n\n\tprogram = made up\n\tpid = ${pid}\n}`);
} else if (what === 'bootstrap') {
  if (alive()) fail(5, 'Bootstrap failed: 5: Input/output error');
  const job = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', rest[1]], { encoding: 'utf8' }));
  process.umask(job.Umask);
  const log = fs.openSync(job.StandardOutPath, 'a');
  const child = spawn(job.ProgramArguments[0], job.ProgramArguments.slice(1), {
    cwd: job.WorkingDirectory, env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, ...job.EnvironmentVariables }, stdio: ['ignore', log, log], detached: true,
  });
  fs.writeFileSync(pidFile, String(child.pid));
  child.unref();
} else if (what === 'bootout') {
  const pid = alive();
  if (!pid) fail(3, 'Boot-out failed: 3: No such process');
  process.kill(pid, 'SIGTERM');
} else fail(64, `stub-launchd: ${what}?`);
