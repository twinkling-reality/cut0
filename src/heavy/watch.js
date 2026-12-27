// The watcher: one small helper process (osascript, part of macOS) that adds up what every heavy job
// takes, with all the programs it started, and stops a job with all of them. cut0 is Node, and Node
// cannot ask macOS what a process is charged with, or reach a program whose parent has ended.
//   osascript -l JavaScript watch.js <milliseconds between looks>
// Told on stdin, one JSON a line:
//   {"on": pid, "job": name}    the program and all it starts belong to the job; with "group": true it
//                               leads a process group of its own, and so does all that is in that group
//   {"in": pid, "job": name}    the same of a group whose leader has ended while others go on in it
//   {"off": pid, "job": name}   it no longer does (a worker that stays for the next job)
//   {"end": name}               the job is over: nothing of it is looked at any more
//   {"stop": name, "grace": ms} stop all of it: asked to end first, killed after the grace
// Says on stdout, one JSON a line:
//   {"level": percent of the memory that is available, "pressure": the kernel's level, "jobs": {name: [bytes, programs]}}
//   {"stopped": name, "found": programs that were still running, "left": programs that would not go}
// When stdin ends, the cut0 that started it is gone: what is left of its jobs is stopped, and it ends.
// Nothing else ends it: whoever tells a whole tree of programs to end reaches this one too, and it would
// go before the programs it is there to stop.
// Only what a job started is ever stopped, each by its id and its start time.
ObjC.import('Foundation');
ObjC.bindFunction('proc_listpids', ['int', ['uint32', 'uint32', 'void *', 'int']]);
ObjC.bindFunction('proc_pidinfo', ['int', ['int', 'int', 'uint64', 'void *', 'int']]);
ObjC.bindFunction('proc_pid_rusage', ['int', ['int', 'int', 'void *']]);
ObjC.bindFunction('sysctlbyname', ['int', ['char *', 'void *', 'void *', 'void *', 'uint64']]);
ObjC.bindFunction('poll', ['int', ['void *', 'uint32', 'int']]);
ObjC.bindFunction('read', ['long', ['int', 'void *', 'uint64']]);
ObjC.bindFunction('write', ['long', ['int', 'void *', 'uint64']]);
ObjC.bindFunction('kill', ['int', ['int', 'int']]);
ObjC.bindFunction('sigaction', ['int', ['int', 'void *', 'void *']]);
ObjC.bindFunction('getpid', ['int', []]);

const SIZE = 65536;
const HUP = 1; const INT = 2; const KILL = 9; const PIPE = 13; const TERM = 15; const CONT = 19;
const buf = $.NSMutableData.dataWithLength(SIZE);
const p = buf.mutableBytes;
const fromBase64 = (s) => $.NSMutableData.dataWithData($.NSData.alloc.initWithBase64EncodedStringOptions(s, 0));
// The first n bytes of the buffer as a string of one character a byte (Latin 1).
const bytes = (n) => $.NSString.alloc.initWithDataEncoding(buf.subdataWithRange($.NSMakeRange(0, n)), 5).js;
const u32 = (s, at) => (s.charCodeAt(at) | s.charCodeAt(at + 1) << 8 | s.charCodeAt(at + 2) << 16 | s.charCodeAt(at + 3) << 24) >>> 0;
const u64 = (s, at) => u32(s, at) + u32(s, at + 4) * 4294967296;

// The processes whose parent is pid, or with PGRP the ones in the group pid leads.
const PARENT = 6; const PGRP = 2;
function childrenOf(pid, by = PARENT) {
  const n = $.proc_listpids(by, pid, p, SIZE);
  const out = [];
  if (n <= 0) return out;
  const s = bytes(n);
  for (let i = 0; i + 4 <= n; i += 4) { const k = u32(s, i); if (k > 1) out.push(k); }
  return out;
}
// A job with more programs than this at once is looked at again at once: one that starts others without
// end has hundreds more by the next usual look.
const MANY = 24; const SOON_MS = 20;
// What macOS charges a process with (memory, also what it keeps compressed) and when it started;
// null when there is none or it has ended.
function costOf(pid) {
  if ($.proc_pid_rusage(pid, 0, p) !== 0) return null;
  const s = bytes(96);
  return { memory: u64(s, 72), start: u64(s, 80) };
}
// The number macOS gives a process once, and the one of the process that started it, which stays
// when that one has ended.
function idOf(pid) {
  if ($.proc_pidinfo(pid, 17, 0, p, 56) < 56) return null;
  const s = bytes(56);
  return { id: u64(s, 16), from: u64(s, 24) };
}
const FOUR = 'BAAAAAAAAAA=';
function number(name) {
  const len = fromBase64(FOUR);
  return $.sysctlbyname(name, p, len.mutableBytes, null, 0) === 0 ? u32(bytes(4), 0) : null;
}

// job name -> { live: Map(pid -> start), ids: Set of the numbers of all it ever started, groups: Set }
const jobs = new Map();
// The processes without a parent that were looked at already, so each is looked up once.
let orphans = new Set();

function take(job, pid) {
  const c = costOf(pid);
  if (!c) return null;
  job.live.set(pid, c.start);
  const i = idOf(pid);
  if (i) job.ids.add(i.id);
  return c;
}
// All of a job that runs now: the memory and the number of programs.
function look(job) {
  let memory = 0;
  const seen = new Set(job.live.keys());
  for (const g of job.groups) {
    const all = childrenOf(g, PGRP);
    for (const pid of all) seen.add(pid);
    // An empty group is over: its number may be another program's one day.
    if (!all.length) job.groups.delete(g);
  }
  const todo = [...seen];
  while (todo.length) {
    const pid = todo.pop();
    const c = costOf(pid);
    if (!c || (job.live.has(pid) && job.live.get(pid) !== c.start)) { job.live.delete(pid); continue; }
    if (!job.live.has(pid)) take(job, pid);
    memory += c.memory;
    for (const k of childrenOf(pid)) if (!seen.has(k)) { seen.add(k); todo.push(k); }
  }
  return memory;
}
// Programs whose parent ended while they went on: told apart by the number of who started them.
function adoptOrphans() {
  const now = childrenOf(1);
  for (const pid of now) {
    if (orphans.has(pid)) continue;
    const i = idOf(pid);
    if (!i) continue;
    for (const job of jobs.values()) if (job.ids.has(i.from) || job.ids.has(i.id)) { take(job, pid); break; }
  }
  orphans = new Set(now);
}
function lookAll() {
  if (!jobs.size) return {};
  for (const job of jobs.values()) look(job);
  adoptOrphans();
  const out = {};
  for (const [name, job] of jobs) { const memory = look(job); out[name] = [memory, job.live.size]; }
  return out;
}

const wait = (ms) => { $.poll(p, 0, ms); };
function tell(job, signal, told = new Set()) {
  for (const [pid, start] of job.live) {
    if (told.has(pid)) continue;
    const c = costOf(pid);
    if (!c || c.start !== start) continue;
    $.kill(pid, signal);
    // One that was paused hears it only once it goes on.
    if (signal === TERM) $.kill(pid, CONT);
    told.add(pid);
  }
  return told;
}
// Stops all of a job, round after round: what a program started in the moment before it was killed is found
// in the next one by the number of who started it. None is paused first, not even for a moment: if this
// ended just then, they would stay so for good.
function stop(name, grace) {
  const job = jobs.get(name);
  if (!job) { say({ stopped: name, found: 0, left: 0 }); return; }
  look(job); adoptOrphans(); look(job);
  const found = job.live.size;
  if (grace > 0 && job.live.size) {
    const told = new Set();
    const until = Date.now() + grace;
    while (job.live.size && Date.now() < until) { tell(job, TERM, told); wait(50); look(job); adoptOrphans(); look(job); }
  }
  // A program that was being started as its parent was killed is listed a moment later: nothing runs only
  // when three looks in a row find nothing, its group among them.
  const groups = [...job.groups];
  for (let round = 0, none = 0; round < 40; round++) {
    for (const g of groups) job.groups.add(g);
    look(job); adoptOrphans(); look(job);
    if (!job.live.size) { if (++none === 3) break; wait(10); continue; }
    none = 0;
    tell(job, KILL);
    wait(round < 5 ? 10 : 50);
  }
  look(job);
  jobs.delete(name);
  say({ stopped: name, found, left: job.live.size });
}

let silent = false;
function say(o) {
  if (silent) return;
  const d = $(`${JSON.stringify(o)}\n`).dataUsingEncoding(4);
  if ($.write(1, d.bytes, d.length) < 0) silent = true;
}
function told(line) {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.on || m.in) {
    if (!jobs.has(m.job)) jobs.set(m.job, { live: new Map(), ids: new Set(), groups: new Set() });
    const job = jobs.get(m.job);
    // A number that leads a program again is another program's.
    if (m.group || (m.in && !costOf(m.in))) job.groups.add(m.on ?? m.in);
    if (m.on) take(job, m.on);
  } else if (m.off) {
    const job = jobs.get(m.job);
    const todo = job?.live.has(m.off) ? [m.off] : [];
    while (todo.length) { const pid = todo.pop(); if (job.live.delete(pid)) todo.push(...childrenOf(pid)); }
  } else if (m.end) jobs.delete(m.end);
  else if (m.stop) stop(m.stop, m.grace ?? 0);
}

function run(argv) {
  const every = Math.max(50, Number(argv[0]) || 1000);
  // Neither writing to a cut0 that is gone nor being told to end may end this before it has stopped what is left.
  const ignore = fromBase64('AQAAAAAAAAAAAAAAAAAAAA==');
  for (const signal of [PIPE, HUP, INT, TERM]) $.sigaction(signal, ignore.mutableBytes, null);
  // poll() on stdin: { fd 0, events POLLIN }
  const input = fromBase64('AAAAAAEAAAA=');
  orphans = new Set(childrenOf(1));
  let text = '';
  let next = 0;
  for (;;) {
    const ready = $.poll(input.mutableBytes, 1, Math.max(0, Math.min(every, next - Date.now())));
    if (ready > 0) {
      const n = Number($.read(0, p, SIZE));
      if (n <= 0) break;
      text += bytes(n);
      for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n')) { const line = text.slice(0, i); text = text.slice(i + 1); told(line); }
    }
    if (Date.now() >= next) {
      say({ level: number('kern.memorystatus_level'), pressure: number('kern.memorystatus_vm_pressure_level'), jobs: lookAll() });
      next = Date.now() + ([...jobs.values()].some((j) => j.live.size > MANY) ? Math.min(every, SOON_MS) : every);
    }
  }
  silent = true;
  for (const name of [...jobs.keys()]) stop(name, 0);
}
