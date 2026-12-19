// A stand-in for launchctl and launchd, for the service tests. It keeps its state in a folder of the
// test's and starts what an agent file names the way launchd does: nothing of the shell's
// environment, the file's umask, working folder and log. What it does about a job that ends is what
// launchd.plist(5) says:
//   KeepAlive         true starts it again however it ended. As a dictionary, SuccessfulExit false
//                     starts it again only after an exit that was not 0, SuccessfulExit true only
//                     after one that was, Crashed true after a signal; any one of them is enough.
//   ThrottleInterval  it is not started more than once in that many seconds, 10 unless the file says
//   ExitTimeOut       seconds from the SIGTERM of a stop to its SIGKILL, 20 unless the file says (the
//                     manual gives no number)
// A stop asked for with bootout holds the agent until its program has ended, as launchd does.
//
//   node stub-launchd.mjs <state folder> print|bootstrap|bootout|kickstart <arguments as launchctl takes them>
//
// In the state folder a test may put `speed` (the waits above are divided by it) and `refuse` (its
// text is the error every bootstrap ends with). It finds there calls.jsonl (every call), events.jsonl
// (each start and each end, with the time), runs, pid (of the job) and launchd (of the stand-in).
// The stand-in ends, and takes its job with it, when the state folder is gone.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const [dir, what, ...rest] = process.argv.slice(2);
const at = (name) => path.join(dir, name);
const read = (name) => { try { return fs.readFileSync(at(name), 'utf8').trim(); } catch { return null; } };
const alive = (name) => { const pid = Number(read(name)); if (!(pid > 0)) return null; try { process.kill(pid, 0); return pid; } catch { return null; } };
const fail = (code, line) => { console.error(line); process.exit(code); };
const speed = () => Number(read('speed')) || 1;

// Holds one loaded agent: the part launchd plays after bootstrap.
function hold(file) {
  const job = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }));
  const throttleMs = () => ((job.ThrottleInterval ?? 10) * 1000) / speed();
  const note = (o) => { try { fs.appendFileSync(at('events.jsonl'), `${JSON.stringify({ at: Date.now(), ...o })}\n`); } catch { /* the state folder is gone */ } };
  let child = null;
  let started = 0;
  let runs = 0;
  let leaving = false;
  let timer = null;
  process.umask(job.Umask ?? 0o022);
  const wanted = (code, signal) => {
    const k = job.KeepAlive;
    if (typeof k !== 'object' || k === null) return k === true;
    const clean = signal === null && code === 0;
    return (k.SuccessfulExit === false && !clean) || (k.SuccessfulExit === true && clean) || (k.Crashed === true && signal !== null) || (k.Crashed === false && signal === null);
  };
  const ended = (code, signal) => {
    child = null;
    note({ ended: code, signal, after_ms: Date.now() - started });
    try { fs.writeFileSync(at('last'), signal ?? String(code)); fs.rmSync(at('pid'), { force: true }); } catch { /* the state folder is gone */ }
    if (leaving) process.exit(0);
    if (wanted(code, signal)) timer = setTimeout(start, Math.max(0, started + throttleMs() - Date.now()));
  };
  function start() {
    timer = null;
    if (child || leaving) return;
    started = Date.now();
    runs += 1;
    fs.writeFileSync(at('runs'), String(runs));
    let log;
    try { log = fs.openSync(job.StandardOutPath, 'a'); } catch (e) { note({ started: null, why: e.code }); return void ended(78, null); }
    child = spawn(job.ProgramArguments[0], job.ProgramArguments.slice(1), {
      cwd: job.WorkingDirectory, env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, ...job.EnvironmentVariables }, stdio: ['ignore', log, log],
    });
    fs.closeSync(log);
    fs.writeFileSync(at('pid'), String(child.pid ?? 0));
    note({ started: child.pid ?? null });
    child.once('error', () => ended(78, null));
    if (child.pid) child.once('exit', ended);
  }
  const leave = () => {
    if (leaving) return;
    leaving = true;
    clearTimeout(timer);
    if (!child) process.exit(0);
    child.kill('SIGTERM');
    setTimeout(() => child?.kill('SIGKILL'), ((job.ExitTimeOut ?? 20) * 1000) / speed());
  };
  process.on('SIGTERM', leave);
  process.on('SIGUSR1', () => { clearTimeout(timer); start(); });
  setInterval(() => { if (!fs.existsSync(dir)) { child?.kill('SIGKILL'); process.exit(0); } }, 500);
  if (job.RunAtLoad === true || job.KeepAlive) start();
}

if (what === 'hold') hold(rest[0]);
else {
  fs.appendFileSync(at('calls.jsonl'), `${JSON.stringify([what, ...rest])}\n`);
  if (what === 'print') {
    if (!alive('launchd')) fail(113, 'Could not find the service in the domain.');
    const pid = alive('pid');
    console.log(`${rest[0]} = {\n\tactive count = ${pid ? 1 : 0}\n\tstate = ${pid ? 'running' : 'not running'}\n\n\tprogram = made up\n\truns = ${read('runs') ?? 0}\n${pid ? `\tpid = ${pid}\n` : ''}\tlast exit code = ${read('last') ?? '(never exited)'}\n}`);
  } else if (what === 'bootstrap') {
    if (read('refuse')) fail(5, read('refuse'));
    if (alive('launchd')) fail(5, 'Bootstrap failed: 5: Input/output error');
    for (const name of ['pid', 'runs', 'last']) fs.rmSync(at(name), { force: true });
    const child = spawn(process.execPath, [process.argv[1], dir, 'hold', rest[1]], { detached: true, stdio: 'ignore' });
    fs.writeFileSync(at('launchd'), String(child.pid));
    child.unref();
  } else if (what === 'bootout') {
    const pid = alive('launchd');
    if (!pid) fail(3, 'Boot-out failed: 3: No such process');
    process.kill(pid, 'SIGTERM');
  } else if (what === 'kickstart') {
    const pid = alive('launchd');
    if (!pid) fail(113, 'Could not find the service in the domain.');
    process.kill(pid, 'SIGUSR1');
  } else fail(64, `stub-launchd: ${what}?`);
}
