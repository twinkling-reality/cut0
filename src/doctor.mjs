// cut0 doctor: what this Mac has and lacks for cut0, as one list of checks.
//
// It needs no running daemon, changes nothing and fetches nothing. Every lookup reads: a program
// on the PATH, a program's own version line, a file's presence and mode, free space, one GET on
// the port, and who holds the data folder (folder-lock.mjs). The database is opened read-only, and
// when it was closed cleanly as an immutable file, so not even SQLite's side files are made (with a
// daemon on it, or after one was killed, SQLite may refresh its own index, cut0.db-shm; the database
// and its log stay as they are). No step it prints can cost a person their record: putting a backup in
// is only named for a database SQLite itself finds damaged, and then as the page that keeps the old
// one (docs/how-to/back-up-and-restore.md). A file that holds a key, a token or a
// one-time link is only looked at from outside (is it there, whose is it, its mode): it is never
// opened, and of the environment only whether a name is set is read, never its value.
//
// Each check is one need:
//   id        a stable name for a program to read
//   name      a short name for a person
//   feature   null for what cut0 needs to start, else the feature that needs it
//   required  true when cut0 does not start without it
//   state     'ready', 'missing', or 'not_needed' (not needed until you use the feature)
//   line      one plain sentence
//   fix       for a miss, the exact command or step that fixes it: printed, never run
//   say       for a miss of a need ingest has (needs.mjs), the same in a few words with no path in
//             them: what a step it stopped says
//   found     what was there, for the port (free, cut0, other) and the footage reader (built, not built)
//   timed_out true when the check ran out of time (it then counts as not ready)
// What failed at ingest for a need that is there now is listed apart (again): the project, how many
// steps, and the command that tries them again. The doctor starts nothing.
// A need of a feature cut0 uses on its main path (ingest, footage analysis) is 'missing' when
// absent; a need of a feature the owner turns on is 'not_needed'. Neither stops the start.
//
// Every check has a time limit (CHECK_MS, or TOOLS_CHECK_MS where three programs answer in turn)
// and says so when it runs out; whatever it started is stopped before the doctor returns. A data or
// key folder that does not answer (a disk that went away) is asked once, and every check that looks
// into it says so instead of asking again.
//
// The engine's own names (where the key folder is, which Python the helpers run with, the source
// files the helpers are built from) are read from the modules that use them, after the Node
// check, so the doctor cannot drift from the daemon and still loads on a Node that is too old.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { whichOn, runProgram, probePort, quoted } from './doctor-probes.mjs';
import { NEEDS, STEP_NEEDS, needSaid } from './needs.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
export const PACKAGE_FILE = path.join(REPO, 'package.json');
export const PYTHON_NEEDS_SCRIPT = path.join(REPO, 'native', 'python-needs.py');

export const CHECK_MS = 5000;
export const TOOLS_CHECK_MS = 10000;
// native/cut0-extract.swift uses SpeechTranscriber and SpeechAnalyzer with no availability guard,
// so it is built against, and runs on, macOS 26 or later (docs/getting-started.md says the same).
export const EXTRACT_MACOS = 26;
// Core Audio process taps (tools/listen/cut0-listen.swift, and TAP_DARWIN in listen.mjs).
export const LISTEN_MACOS = [14, 2];
// The model files the helpers open, by the names the code that opens them uses:
// extract.mjs and native/faces-reid.py; native/siglip2.py and visual-search.mjs; vlm.mjs.
export const FACE_MODELS = ['scrfd_10g_bnkps.onnx', 'glintr100.onnx'];
export const VISUAL_MODELS = [
  { id: 'tokenizer', name: 'Tokenizer', any: ['tokenizer.model'] },
  { id: 'text-model', name: 'Text model', any: ['onnx/text_model_int8.onnx', 'onnx/text_model.onnx'] },
  { id: 'vision-model', name: 'Vision model', any: ['onnx/vision_model.onnx', 'onnx/vision_model_fp16.onnx', 'vision_model.onnx', 'vision_model_fp16.onnx'] },
];
export const VLM_MODELS = ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf'];
// What each Python helper imports, as the module and the name pip installs it by.
export const FACE_MODULES = [['numpy', 'numpy'], ['cv2', 'opencv-python'], ['onnxruntime', 'onnxruntime']];
export const VISUAL_MODULES = [...FACE_MODULES, ['sentencepiece', 'sentencepiece'], ['PIL', 'pillow']];
export const SEPARATE_MODULES = [['torch', 'torch'], ['torchaudio', 'torchaudio'], ['numpy', 'numpy']];
// Where Claude Code can be sent elsewhere by its environment, none of which a run is given (ENV_KEEP
// in runner-route.mjs): names only.
const ROUTING_NAMES = ['ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];

class Limit extends Error { constructor(line, fix) { super(line); this.fix = fix; } }
const SILENT = Symbol('silent');
const RESTORE = 'docs/how-to/back-up-and-restore.md';
const PRIVACY = 'Allow it in System Settings > Privacy & Security > Files and Folders, or Full Disk Access, for the app you run cut0 from, then run cut0 doctor again.';
const AGAIN = 'Run cut0 doctor again; if it says the same, run the program this check names by hand to see why it does not answer.';
const once = (fn) => { let p; return () => (p ??= fn()); };
const isFile = async (p) => { try { return (await fsp.stat(p)).isFile(); } catch { return false; } };
const isDir = async (p) => { try { return (await fsp.stat(p)).isDirectory(); } catch { return false; } };
const inside = (child, parent) => { const rel = path.relative(parent, child); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
const gb = (bytes) => (bytes >= 10 * 1024 ** 3 ? Math.floor(bytes / 1024 ** 3) : Math.floor((bytes / 1024 ** 3) * 10) / 10);
const sourceTag = async (file) => crypto.createHash('sha256').update(await fsp.readFile(file)).digest('hex').slice(0, 12);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// What a promise gives, or SILENT when it has not settled in time.
const within = async (promise, ms) => {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(SILENT), ms); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
};

// The real path of a folder, through its nearest parent when it is not there yet: the path the
// daemon will have for it once it has made it.
async function realOf(dir, realpath) {
  const rest = [];
  for (let up = path.resolve(dir); ; up = path.dirname(up)) {
    try { return path.join(await realpath(up), ...rest); } catch { /* look one up */ }
    if (up === path.dirname(up)) return path.resolve(dir);
    rest.unshift(path.basename(up));
  }
}

async function nearestExisting(dir) {
  let at = path.resolve(dir);
  for (;;) {
    try { await fsp.stat(at); return at; } catch { /* look one up */ }
    const up = path.dirname(at);
    if (up === at) return at;
    at = up;
  }
}

// The engine's names, from the modules that own them.
async function engineParts() {
  const [daemon, extract, listen, browser, route, claude, records, batches, visual, awake, service, lock, look, chain, keys, backup, check, cost, upkeep, safe] = await Promise.all([
    import('./daemon.mjs'), import('./extract.mjs'), import('./listen.mjs'), import('./listen-browser.mjs'), import('./runner-route.mjs'),
    import('./claude-code/connector.mjs'), import('./records.mjs'), import('./batches/schema.mjs'), import('./visual-search.mjs'),
    import('./keep-awake.mjs'), import('./service.mjs'), import('./folder-lock.mjs'), import('./log-look.mjs'), import('./store-chain.mjs'),
    import('./key-folder.mjs'), import('./backup.mjs'), import('./log-check.mjs'), import('./run-cost.mjs'), import('./upkeep.mjs'), import('./sqlite-safe.mjs'),
  ]);
  return {
    defaultKeyDir: daemon.defaultKeyDir, keyDirOf: keys.keyDirOf, keysFromOutside: keys.keysFromOutside, readRecord: keys.readRecord, eventsLeft: keys.eventsLeft, newerLog: check.newerLog, keptSaid: upkeep.keptSaid, listBackups: backup.listBackups, backupsSeen: backup.backupsSeen, markOf: backup.markOf, DEFAULT_PORT: daemon.DEFAULT_PORT,
    SWIFT_SOURCE: extract.SWIFT_SOURCE, findOnnxPython: extract.findOnnxPython,
    LISTEN_SOURCE: listen.LISTEN_SOURCE, separateCommand: listen.separateCommand, CHROME: browser.CHROME,
    FREE_LINE: cost.FREE_LINE, RUN_LIMIT: `${cost.usd(cost.DEFAULT_COST_MAX_USD)} unless you set another limit for a film (${cost.COST_SETTING})`,
    FIREWORKS_KEY_FILE: route.FIREWORKS_KEY_FILE, MANAGED_SETTINGS: route.MANAGED_SETTINGS,
    claudeRoot: claude.defaultRoot, SCHEMA_KEYED: records.SCHEMA_KEYED,
    // An unattended batch stops under this much free space (its default min_free_gb), so the
    // doctor asks for the same.
    FREE_FLOOR_GB: batches.DEFAULT_BATCH_LIMITS.min_free_gb,
    siglipDir: visual.defaultSiglipModelsDir, CAFFEINATE: awake.DEFAULT_CAFFEINATE,
    agentState: service.agentState, agentGone: service.agentGone, defaultAgentsDir: service.defaultAgentsDir, installCommand: service.installCommand, readAgent: service.readAgent,
    folderHolder: lock.folderHolder, lookAtLog: look.lookAtLog, linkBreak: look.linkBreak, openToLook: look.openToLook, noRoomAt: safe.noRoomAt, readHeadFile: chain.readHeadFile, command: keys.command,
  };
}

// The steps of ingest that failed for a need, by project and need, the newest run of each step and
// read without changing anything. A log that cannot be read, or that keeps no reasons, has none to tell.
export async function failedFor(file, openToLook) {
  let db;
  try {
    db = await openToLook(file);
    // What waits for a folder that was taken out is no trouble of a film's.
    (await import('./clips-out.mjs')).hideIn(db);
    return db.prepare(`SELECT project, json_extract(data, '$.why') AS why, count(*) AS n, sum(kind = 'scan') AS scans FROM jobs
      WHERE status = 'failed' AND project IS NOT NULL AND json_extract(data, '$.why') IN (${STEP_NEEDS.map(() => '?').join(', ')})
      AND id IN (SELECT max(id) FROM jobs GROUP BY project, ref, kind) GROUP BY project, why ORDER BY project, why`).all(...STEP_NEEDS);
  } catch { return []; } finally {
    try { db?.close(); } catch { /* never opened */ }
  }
}

const sayState = (def, r) => (r.state ?? (r.ok ? 'ready' : def.required || def.main ? 'missing' : 'not_needed'));
const row = (def, r) => ({
  id: def.id, name: def.name, feature: def.feature, required: def.required, state: sayState(def, r), line: r.line, fix: r.ok ? null : r.fix ?? null,
  ...(!r.ok && r.say ? { say: r.say } : {}),
  ...(r.found !== undefined ? { found: r.found } : {}), ...(r.timed_out ? { timed_out: true } : {}),
});

// One check under its time limit. A check that throws is reported as not ready, with its reason.
async function limited(def, ms) {
  const out = (line, fix = AGAIN) => row(def, { ok: false, timed_out: true, line, fix });
  // A check still going at its limit ends by itself later; its end is then no one's to hear.
  const going = Promise.resolve().then(def.fn);
  going.catch(() => {});
  try {
    const r = await within(going, ms);
    return r === SILENT ? out(`This check did not finish within ${ms / 1000} s, so cut0 cannot say.`) : row(def, r);
  } catch (e) {
    if (e instanceof Limit) return out(e.message, e.fix);
    return row(def, { ok: false, line: `This could not be checked: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}.`, fix: 'Run cut0 doctor again.' });
  }
}

// opts: dataDir (needed), usualData (the clone's own place for its data), keyDir, backupDir, port, binDir, cacheDir, claudeProjects, agent (the program of
//       Ask and Agent runs), separate (the separation model's folder, or the command the daemon
//       was given for it) and separateDevice, agentsDir (where the service's file would be),
//       running (true when the daemon asks about itself: the port is its own), broken (what that
//       daemon knows to be wrong with its log), kept (the daemon's comparison of what it keeps of the films), fireworks (true when that daemon holds a key), only: 'start'
//       (only what stops a start) or 'steps' (only what the steps of ingest need: STEP_NEEDS).
// deps: the lookups, for tests: nodeVersion, platform, env, which, run, probePort, statfs, volumeOf, realpath,
//       python, uid, limitMs, toolsLimitMs, packageFile, parts (any of the engine's names).
export async function runDoctor(opts = {}, deps = {}) {
  if (typeof opts.dataDir !== 'string' || !opts.dataDir) throw new Error('cut0 doctor: dataDir must be given');
  const stop = new AbortController();
  const d = {
    nodeVersion: process.versions.node, platform: process.platform, env: process.env, uid: process.getuid?.() ?? null, run: runProgram, probePort,
    statfs: (dir) => fsp.statfs(dir), volumeOf: async (dir) => (await fsp.stat(dir)).dev, realpath: (p) => fsp.realpath(p), limitMs: CHECK_MS, toolsLimitMs: TOOLS_CHECK_MS, packageFile: PACKAGE_FILE, ...deps,
  };
  const which = d.which ?? ((name) => whichOn(name, d.env.PATH ?? ''));
  const notMine = (st) => d.uid !== null && d.uid !== undefined && st.uid !== d.uid;
  const set = (name) => typeof d.env[name] === 'string' && d.env[name].trim() !== '';
  // A program's answer within the limit; a program that does not answer in time ends its check.
  const ask = async (cmd, args, ms = d.limitMs) => {
    const r = await d.run(cmd, args, { timeoutMs: ms, signal: stop.signal });
    if (r?.timedOut) throw new Limit(`${cmd} did not answer within ${ms / 1000} s, so cut0 cannot say.`);
    return r ?? { missing: true };
  };

  const dataDir = path.resolve(opts.dataDir);
  const pkg = JSON.parse(await fsp.readFile(d.packageFile, 'utf8'));
  const nodeNeed = Number(/(\d+)/.exec(String(pkg.engines?.node ?? ''))?.[1] ?? 0);
  const nodeHave = Number(String(d.nodeVersion).split('.')[0]);
  const defs = [];
  const add = (id, name, feature, kind, fn, ms = d.limitMs) => defs.push({ id, name, feature, required: kind === 'start', main: kind === 'main', fn, ms });

  add('node', 'Node.js', null, 'start', async () => (nodeHave >= nodeNeed
    ? { ok: true, line: `${d.nodeVersion}; cut0 needs ${nodeNeed} or later.` }
    : { ok: false, line: `This is ${d.nodeVersion}, and cut0 needs ${nodeNeed} or later.`, fix: `Install Node.js ${nodeNeed} or later (https://nodejs.org, or: brew install node), then run cut0 doctor again.` }));

  const finish = (checks, more = {}) => {
    const stops = checks.filter((c) => c.required && c.state !== 'ready').map((c) => c.id);
    const counts = { ready: 0, missing: 0, not_needed: 0 };
    for (const c of checks) counts[c.state] += 1;
    const ok = stops.length === 0;
    return {
      ok,
      line: ok ? 'Nothing stops cut0 from starting on this Mac.' : `cut0 cannot start yet: ${plural(stops.length, 'thing', 'things')} to fix first.`,
      stops, counts, data: dataDir, ...more, checks,
    };
  };
  // On a Node that is too old the engine's modules do not load, so the rest waits for Node.
  if (nodeHave < nodeNeed) {
    const checks = [await limited(defs[0], d.limitMs)];
    return finish(checks, { skipped: `The other checks need Node.js ${nodeNeed}: they were not run.` });
  }

  const parts = { ...(await engineParts()), ...(d.parts ?? {}) };
  // The two folders by their real paths, each asked once and within the limit.
  const silent = [];
  const real = async (dir) => {
    const r = await within(realOf(dir, d.realpath), d.limitMs);
    if (r !== SILENT) return r;
    silent.push(dir);
    return dir;
  };
  const realData = await real(dataDir);
  const keysRoot = path.dirname(parts.defaultKeyDir(realData));
  const givenKeys = path.resolve(opts.keyDir ?? parts.keyDirOf(realData, { root: keysRoot }));
  const keyDir = await real(givenKeys);
  const at = (p) => {
    const dir = silent.find((s) => inside(p, s));
    if (dir) throw new Limit(`${dir} did not answer within ${d.limitMs / 1000} s, so cut0 cannot say.`, 'See that the disk this folder is on is connected, or name another folder, then run cut0 doctor again.');
    return p;
  };
  const port = opts.port ?? parts.DEFAULT_PORT;
  const binDir = path.resolve(opts.binDir ?? path.join(realData, 'bin'));
  const cacheDir = typeof opts.cacheDir === 'string' ? path.resolve(opts.cacheDir) : set('CUT0_EXTRACT_CACHE') ? path.resolve(d.env.CUT0_EXTRACT_CACHE.trim()) : null;
  const dbFile = path.join(realData, 'cut0.db');

  // ---------- what several checks ask, asked once ----------
  // The head kept in the key folder is read first: while a cut0 writes, the log is only ever ahead of it.
  const head = once(async () => { at(keyDir); return parts.readHeadFile(path.join(keyDir, 'head.json')); });
  const log = once(async () => {
    const kept = silent.length ? null : await head();
    return parts.lookAtLog(at(dbFile), { at: kept?.id ?? null, own: opts.running === true, busyMs: Math.min(3000, Math.max(500, d.limitMs - 1000)) });
  });
  const noRoom = async () => { const st = await d.statfs(at(realData)).catch(() => null); return !!st && parts.noRoomAt(realData, () => Number(st.bavail) * Number(st.bsize)); };
  // Which cut0 has this data folder, or null.
  const holder = once(async () => { try { return await parts.folderHolder(at(realData)); } catch { return null; } });
  const macos = once(async () => {
    if (d.platform !== 'darwin') return { version: null, major: 0, minor: 0 };
    const r = await ask('/usr/bin/sw_vers', ['-productVersion']);
    const m = /^(\d+)(?:\.(\d+))?/.exec(String(r.stdout ?? '').trim());
    return m && r.code === 0 ? { version: String(r.stdout).trim(), major: Number(m[1]), minor: Number(m[2] ?? 0) } : { version: null, major: 0, minor: 0 };
  });
  // The developer tools: asked for their folder first, since the swiftc in /usr/bin is a stand-in
  // that opens an install window when no tools are there, and the doctor opens nothing.
  const tools = once(async () => {
    if (d.platform !== 'darwin') return { dir: null };
    const sel = await ask('/usr/bin/xcode-select', ['-p'], d.toolsLimitMs);
    const dir = sel.code === 0 ? String(sel.stdout).trim() : null;
    if (!dir || !(await isDir(dir))) return { dir: null };
    const swiftc = await which('swiftc');
    if (!swiftc) return { dir, swiftc: null, swift: null };
    const v = await ask(swiftc, ['--version'], d.toolsLimitMs);
    const swift = v.code === 0 ? /Swift version ([\d.]+)/.exec(`${v.stdout}\n${v.stderr}`)?.[1] ?? null : null;
    if (!swift) return { dir, swiftc, swift: null };
    const s = await ask('/usr/bin/xcrun', ['--sdk', 'macosx', '--show-sdk-version'], d.toolsLimitMs);
    const sdk = s.code === 0 && /^\d+(\.\d+)*$/.test(String(s.stdout).trim()) ? String(s.stdout).trim() : null;
    return { dir, swiftc, swift, sdk, sdkMajor: sdk ? Number(sdk.split('.')[0]) : null };
  });
  // One Python and the modules it has, looked up without importing them (native/python-needs.py; -B:
  // no compiled file is written). The python3 in /usr/bin is a stand-in of the same kind as swiftc.
  const probes = new Map();
  const python = (name, modules, isolated = false) => {
    const key = `${name}\0${isolated}`;
    if (!probes.has(key)) {
      probes.set(key, (async () => {
        const file = await which(name);
        if (!file || (file === '/usr/bin/python3' && !(await tools()).dir)) return { file: null };
        const r = await ask(file, ['-B', ...(isolated ? ['-I'] : []), PYTHON_NEEDS_SCRIPT, ...modules]);
        let answer = null;
        try { answer = JSON.parse(String(r.stdout ?? '').trim().split('\n').pop()); } catch { /* not its answer */ }
        if (r.code !== 0 || !answer || typeof answer.modules !== 'object') return { file, failed: r.missing ? 'it could not be run' : `it ended with code ${r.code}` };
        return { file, version: String(answer.python), managed: answer.managed === true, modules: answer.modules };
      })());
    }
    return probes.get(key);
  };
  const helperName = d.python ? d.python() : parts.findOnnxPython();
  const helperModules = [...new Set(VISUAL_MODULES.map(([m]) => m))];
  const helper = () => python(helperName, helperModules);
  // A package that is not there, with the command that installs it: pip, or where pip refuses this
  // Python (Homebrew's), a virtual environment beside the data folder that cut0 is then started with.
  const notInstalled = (p, pip) => {
    if (!p.managed) return { ok: false, line: `Not installed for ${p.file}.`, fix: `${quoted(p.file)} -m pip install ${pip}` };
    const dir = path.join(path.dirname(dataDir), 'cut0-python');
    const own = quoted(path.join(dir, 'bin', 'python'));
    return {
      ok: false,
      line: `Not installed for ${p.file}, which takes no packages of its own. The step below makes a Python for cut0 in ${dir}; start cut0, or install its service, with CUT0_PYTHON=${own} set after it.`,
      fix: `${quoted(p.file)} -m venv ${quoted(dir)} && ${own} -m pip install ${pip}`,
    };
  };

  // What stands in the way of cut0 using its data or key folder, or null. A folder of yours with
  // another mode does not: cut0 sets it to 700 at each start.
  const barred = async (dir, st, what, flag) => {
    if (notMine(st)) return { ok: false, line: `${dir} belongs to another user, and cut0 sets its ${what} folder to mode 700 at each start.`, fix: `Name a folder of your own: ${flag} <folder>.` };
    try { await fsp.access(dir, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK); } catch (e) {
      if (e?.code === 'EROFS') return { ok: false, line: `${dir} is on a disk that can only be read.`, fix: `Name a folder on another disk: ${flag} <folder>.` };
      if (e?.code === 'EPERM') return { ok: false, line: `macOS does not let this program into ${dir}.`, fix: PRIVACY };
      if ((st.mode & 0o500) !== 0o500) return { ok: false, line: `${dir} is closed, so cut0 doctor cannot look inside it.`, fix: `chmod 700 ${quoted(dir)}` };
    }
    // Where macOS keeps a program out it only says so once the folder is opened.
    try { await fsp.readdir(dir); } catch (e) { if (e?.code === 'EPERM') return { ok: false, line: `macOS does not let this program look into ${dir}.`, fix: PRIVACY }; }
    return null;
  };

  // ---------- what cut0 needs to start ----------
  add('data', 'Data folder', null, 'start', async () => {
    let st = null;
    at(dataDir);
    try { st = await fsp.stat(dataDir); } catch (e) { if (e?.code !== 'ENOENT') return { ok: false, line: `${dataDir} cannot be read (${e.code ?? e.message}).`, fix: 'Name another folder: --data <folder>.' }; }
    if (st && !st.isDirectory()) return { ok: false, line: `${dataDir} is a file, not a folder.`, fix: 'Name a folder for the data: --data <folder>.' };
    if (st) return (await barred(dataDir, st, 'data', '--data')) ?? { ok: true, line: `${dataDir} is there and yours to write.` };
    const up = await nearestExisting(dataDir);
    try { await fsp.access(up, fs.constants.W_OK | fs.constants.X_OK); } catch {
      return { ok: false, line: `${dataDir} is not there, and cut0 cannot make it: ${up} is not yours to write.`, fix: 'Name a folder you can write to: --data <folder>.' };
    }
    if (!(await isDir(up))) return { ok: false, line: `${dataDir} is not there, and cut0 cannot make it: ${up} is a file.`, fix: 'Name a folder for the data: --data <folder>.' };
    return { ok: true, line: `${dataDir} is not there yet; cut0 makes it at the first start.` };
  });

  add('database', 'Database', null, 'start', async () => {
    const l = await log();
    const left = l ? null : parts.eventsLeft(at(realData), [...(opts.keyDir ? ['--keys', givenKeys] : []), ...(opts.backupDir ? ['--backups', path.resolve(opts.backupDir)] : [])]);
    if (left) return { ok: false, ...left };
    if (!l) return { ok: true, line: 'No database yet; cut0 makes one at the first start.' };
    const no = (line, fix) => ({ ok: false, line, fix });
    const db = quoted(dbFile);
    if (l.why === 'shut') return no('This cannot be looked at until the data folder above is opened.', 'Fix the data folder above, then run cut0 doctor again.');
    if (l.why === 'closed') return no('cut0.db is there and you may not read it: its permissions are closed.', `chmod 600 ${db}`);
    if (l.why === 'readonly') return no('cut0.db can be read and not written, so cut0 cannot use it.', `chmod 600 ${db}`);
    if (l.why === 'other') return no('cut0.db belongs to another user of this Mac.', 'Run cut0 as that user, or name a data folder of your own: --data <folder>.');
    if (l.why === 'macos') return no('macOS does not let this program open cut0.db: the app you run this from may not use that folder, or the file is locked in the Finder.', `${PRIVACY} To unlock the file: chflags nouchg ${db}`);
    if (l.why === 'busy') return no('cut0.db is busy: another program held it all the time this looked.', 'Wait a moment and run cut0 doctor again. If it says the same, close what has the file open: a database browser, a copy or a sync.');
    if (l.why === 'damaged') return no(`cut0.db is damaged (${l.error}).`, `Leave it where it is. This lists your backups, and then puts in the one you name and keeps this one beside it (${RESTORE}): ${parts.command('restore', '--data', dataDir, ...(opts.keyDir ? ['--keys', givenKeys] : []))}`);
    if (l.why && await noRoom()) return no('cut0.db cannot be opened: the disk it is on is full. That does not mean that it is damaged.', 'Free some space on that disk, then run this again.');
    if (l.why) return no(`cut0.db could not be read (${l.error}); that does not mean that it is damaged.`, 'Leave it as it is and run cut0 doctor again. If it says the same, see that the disk it is on is connected and has no errors (Disk Utility, First Aid).');
    if (l.schema !== null && l.schema > parts.SCHEMA_KEYED) {
      return { ok: false, line: `cut0.db was written by a newer cut0 (its log is at version ${l.schema}; this clone knows up to ${parts.SCHEMA_KEYED}).`, fix: 'Update this clone (git pull), then run cut0 doctor again.' };
    }
    if (l.waits) return { ok: true, line: `cut0.db opens read-only: at least ${plural(l.events, 'event', 'events')} in its log. Newer ones wait in cut0.db-wal, beside it, and cut0 takes them in at its next start: leave both files where they are.` };
    return { ok: true, line: `cut0.db opens read-only: ${plural(l.events, 'event', 'events')} in its log.` };
  });

  add('log-version', 'Log', null, 'start', async () => {
    const l = await log();
    if (!l || l.why || !l.events) return { ok: true, line: 'No event to read yet, or none that can be read: see the database above.' };
    if (l.waits) return { ok: true, line: 'Its newest events wait in cut0.db-wal. cut0 looks at them at its next start, before it changes anything.' };
    const newer = parts.newerLog(at(dbFile));
    if (newer) return { ok: false, line: `${newer.charAt(0).toUpperCase()}${newer.slice(1)}`, fix: 'Update this clone (git pull), then run cut0 doctor again.' };
    const { broken, seen } = opts.broken ? { broken: opts.broken()?.event, seen: l.events } : await parts.linkBreak(at(dbFile)).catch(() => ({ broken: null, seen: 0 }));
    if (broken) {
      return {
        ok: false, line: `The log does not hold together at event ${broken}: it was changed outside cut0, or written while the disk was full. cut0 writes nothing more to it, and does not start on it.`,
        fix: `${(await holder()) || opts.running ? 'Stop cut0. Then put' : 'Put'} a backup from before event ${broken} in its place; the database there now is kept beside it. This lists them: ${parts.command('restore', '--data', dataDir, ...(opts.keyDir ? ['--keys', givenKeys] : []), ...(opts.backupDir ? ['--backups', path.resolve(opts.backupDir)] : []))}`,
      };
    }
    return { ok: true, line: `This cut0 knows every kind of event in it${seen >= l.events ? ', and each follows the one before it' : seen ? `, and each of the first ${seen} follows the one before it` : ''}.` };
  });

  add('keys', 'Key folder', null, 'start', async () => {
    if (inside(keyDir, realData) || inside(realData, keyDir)) {
      return { ok: false, line: `The key folder (${keyDir}) and the data folder must each be outside the other.`, fix: 'Name a key folder elsewhere: --keys <folder>.' };
    }
    let st = null;
    at(keyDir);
    try { st = await fsp.stat(keyDir); } catch { /* not there yet */ }
    const there = !!st?.isDirectory();
    if (st && !there) return { ok: false, line: `${keyDir} is a file, not a folder.`, fix: 'Name a folder for the keys: --keys <folder>.' };
    const bar = there ? await barred(keyDir, st, 'key', '--keys') : null;
    if (bar) return bar;
    const l = await log();
    const events = l?.events ?? 0;
    const keyed = events > 0 && l.schema >= parts.SCHEMA_KEYED;
    const hasKey = there && await isFile(path.join(keyDir, 'log.key'));
    // Its size alone: 64 letters and digits. The key is never opened.
    const keySize = hasKey ? (await fsp.stat(path.join(keyDir, 'log.key'))).size : 0;
    if (hasKey && (keySize < 64 || keySize > 70)) {
      return { ok: false, line: `log.key in ${keyDir} is not a key: it is ${plural(keySize, 'byte', 'bytes')} long, and a key is 64 letters and digits.`, fix: 'Put log.key back from your copy of the key folder.' };
    }
    if (hasKey) {
      try { await fsp.access(path.join(keyDir, 'log.key'), fs.constants.R_OK); } catch {
        return { ok: false, line: `log.key is in ${keyDir} and cannot be read: its permissions are closed, or it belongs to another user of this Mac. It is not lost.`, fix: `chmod 600 ${quoted(path.join(keyDir, 'log.key'))}` };
      }
    }
    const usual = typeof opts.usualData === 'string' && await real(path.resolve(opts.usualData)) === realData;
    // With events that wait in cut0.db-wal the end of the log is not seen, so only a missing key is said.
    const wrong = l?.why || (l?.waits && hasKey) ? null : parts.keysFromOutside({ dataDir: realData, dir: keyDir, root: keysRoot, given: !!opts.keyDir, hasKey, events, keyed, usual, running: opts.running === true });
    if (wrong) return wrong;
    if (hasKey && events > 0 && !(await isFile(path.join(keyDir, 'head.json')))) {
      return { ok: false, line: `The log head cut0 keeps in ${keyDir} is missing, so it cannot tell whether events were cut off the log.`, fix: 'Put head.json back from your copy of the key folder. Start with --accept-log only if you know why it is gone.' };
    }
    const kept = hasKey && !l?.why ? await head() : null;
    if (l && kept?.id > events && !l.waits) {
      return { ok: false, line: `The log in the data folder ${events ? `ends at event ${events}` : 'is empty'}, and the head kept in ${keyDir} is event ${kept.id}: its newest events are missing.`, fix: `Look for the newer cut0.db first, with its cut0.db-wal, and name the folder it is in: --data <folder>. Else put a backup in (${RESTORE}): ${parts.command('restore', '--data', dataDir, ...(opts.keyDir ? ['--keys', givenKeys] : []), ...(opts.backupDir ? ['--backups', path.resolve(opts.backupDir)] : []))}` };
    }
    if (hasKey && events > 0 && !kept && !l?.why) {
      return { ok: false, line: `The log head cut0 keeps in ${keyDir} cannot be read, so it cannot tell whether events were cut off the log.`, fix: 'Put head.json back from your copy of the key folder.' };
    }
    if (there) return { ok: true, line: hasKey ? `${keyDir} holds the log key.` : `${keyDir} is there; cut0 makes its keys at the first start.` };
    return { ok: true, line: `No key folder yet; cut0 makes ${keyDir} at the first start.` };
  });

  add('port', 'Port', null, 'start', async () => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, line: `${port} is not a port.`, fix: 'Give a number from 1 to 65535: --port <number>.' };
    if (opts.running) return { ok: true, found: 'cut0', line: `cut0 is answering on ${port}: this is the daemon you asked.` };
    const waited = Math.max(500, d.limitMs - 500);
    const [r, has] = await Promise.all([d.probePort(port, { timeoutMs: waited }), holder()]);
    const start = (p) => `CUT0_PORT=${p} CUT0_DATA=${quoted(dataDir)} zsh scripts/dev.zsh start${opts.keyDir ? ` --keys ${quoted(givenKeys)}` : ''}`;
    if (has) {
      const who = `${has.older ? 'An older cut0' : 'cut0'}${has.pid ? ` (process ${has.pid})` : ''}`;
      const held = { found: 'cut0' };
      if (has.what) return { ok: false, ...held, line: `${has.what}${has.pid ? ` (process ${has.pid})` : ''} is at work on this data folder, so cut0 cannot start on it now.`, fix: 'Run cut0 doctor again when it has ended.' };
      if (has.state === 'starting' || has.state === 'stopping') return { ok: true, ...held, line: `${who} is ${has.state} on this data folder.` };
      if (has.port === port && r.state === 'cut0') return { ok: true, ...held, line: `cut0 is already answering on ${port} for this data folder${has.pid ? ` (process ${has.pid})` : ''}.` };
      if (has.port && has.port !== port) {
        return { ok: false, ...held, line: `${who} is already running on this data folder, on port ${has.port}, and only one can at a time.`, fix: `Use that one, or stop it first: ${has.port === parts.DEFAULT_PORT ? '' : `CUT0_PORT=${has.port} `}zsh scripts/dev.zsh stop` };
      }
      return { ok: false, ...held, timed_out: r.silent === true, line: `${who} has ${has.port ? `port ${has.port}` : 'this data folder'} and did not answer within ${waited / 1000} s: it is busy or stuck.`, fix: `Wait a minute and run cut0 doctor again. If it says the same${has.pid ? `, stop it: kill ${has.pid}` : ', restart this Mac'}` };
    }
    if (r.state === 'free') return { ok: true, found: 'free', line: `${port} is free.` };
    return {
      ok: false, found: r.state, ...(r.silent ? { timed_out: true } : {}),
      line: r.state === 'cut0' ? `A cut0 with another data folder is answering on ${port}, so one cannot start here for ${dataDir}.`
        : r.silent ? `Something holds ${port} and did not answer within ${waited / 1000} s. It is no cut0 with this data folder.` : `Another program is answering on ${port}.`,
      fix: start(port + 1),
    };
  });

  if (opts.only !== 'start') {
    // ---------- ingest ----------
    const media = (name, without) => add(name, name, 'ingest', 'main', async () => {
      const file = await which(name);
      if (!file) return { ok: false, line: `Not on your PATH, so ${without}.`, ...needSaid(name) };
      const r = await ask(file, ['-hide_banner', '-version']);
      const version = r.code === 0 ? new RegExp(`^${name} version (\\S+)`, 'm').exec(String(r.stdout))?.[1] ?? null : null;
      if (!version) return { ok: false, line: `${file} did not answer with its version${r.code ? ` (it ended with code ${r.code})` : ''}.`, ...needSaid(name, 'broken') };
      return { ok: true, line: `${version} at ${file}.` };
    });
    media('ffmpeg', 'cut0 cannot make proxies, previews or stills, or measure loudness and motion');
    media('ffprobe', 'cut0 cannot read a media file at ingest');

    add('disk', NEEDS.disk.name, 'ingest', 'main', async () => {
      const st = await d.statfs(await nearestExisting(at(dataDir)));
      const free = Number(BigInt(st.bavail) * BigInt(st.bsize));
      const floor = parts.FREE_FLOOR_GB;
      if (free >= floor * 1024 ** 3) return { ok: true, line: `${gb(free)} GB free where the data folder is; cut0 wants ${floor} GB or more.` };
      return {
        ok: false,
        line: `Only ${gb(free)} GB free where the data folder is. Under ${floor} GB an unattended batch stops, and proxies, previews and the nightly backups may not fit.`,
        ...needSaid('disk'),
      };
    });

    // ---------- footage analysis: the footage reader, a Swift program (extract.mjs) ----------
    add('macos', NEEDS.macos.name, 'footage analysis', 'main', async () => {
      const m = await macos();
      if (d.platform !== 'darwin') return { ok: false, line: 'This is not a Mac; cut0 measures sound, speech and pictures with macOS.', ...needSaid('macos', 'other') };
      if (!m.version) return { ok: false, line: 'The macOS version could not be read (sw_vers gave none).', ...needSaid('macos', 'unread') };
      if (m.major >= EXTRACT_MACOS) return { ok: true, line: `${m.version}; cut0's footage reader needs ${EXTRACT_MACOS} or later.` };
      return { ok: false, line: `This Mac runs ${m.version}; cut0's footage reader, which measures sound, speech and pictures, needs ${EXTRACT_MACOS} or later.`, ...needSaid('macos') };
    });

    add('tools', NEEDS.tools.name, 'footage analysis', 'main', async () => {
      const t = await tools();
      if (d.platform !== 'darwin') return { ok: false, line: 'cut0\'s footage reader is built with Apple\'s Swift compiler, which this system does not have.', ...needSaid('tools', 'other') };
      if (!t.dir) return { ok: false, line: 'Neither Xcode nor the Command Line Tools are installed, so cut0 cannot build its footage reader.', ...needSaid('tools') };
      if (!t.swift) return { ok: false, line: `The developer tools in ${t.dir} have no Swift compiler that answers.`, ...needSaid('tools') };
      if (t.sdkMajor !== null && t.sdkMajor !== undefined && t.sdkMajor < EXTRACT_MACOS) {
        return { ok: false, line: `Swift ${t.swift} is here, with the macOS ${t.sdk} SDK; cut0's footage reader needs the macOS ${EXTRACT_MACOS} SDK.`, ...needSaid('tools', 'old') };
      }
      return { ok: true, line: `Swift ${t.swift}${t.sdk ? ` with the macOS ${t.sdk} SDK` : ''}, in ${t.dir}.` };
    }, d.toolsLimitMs);

    add('extractor', NEEDS.extractor.name, 'footage analysis', 'main', async () => {
      const name = `cut0-extract-${await sourceTag(parts.SWIFT_SOURCE)}`;
      if (await isFile(at(path.join(binDir, name)))) return { ok: true, found: 'built', line: `Built (${name} in the data folder).` };
      if (cacheDir && await isFile(path.join(cacheDir, name))) return { ok: true, found: 'built', line: `A built copy is in ${cacheDir}; cut0 takes it at the first ingest.` };
      const [m, t] = [await macos(), await tools()];
      const can = m.major >= EXTRACT_MACOS && !!t.swift && !(t.sdkMajor !== null && t.sdkMajor !== undefined && t.sdkMajor < EXTRACT_MACOS);
      if (can) return { ok: true, found: 'not built', line: 'Not built yet; cut0 builds it from native/cut0-extract.swift at the first ingest.' };
      return { ok: false, line: 'cut0\'s footage reader is not built, and cannot be built here until macOS and the developer tools above are ready.', ...needSaid('extractor') };
    }, d.toolsLimitMs);

    // ---------- the Python helpers: face matching and visual search ----------
    const pythonNeeds = (prefix, feature, modules, why) => {
      add(`${prefix}.python`, 'Python', feature, 'optional', async () => {
        const p = await helper();
        if (!p.file) return { ok: false, line: `No Python was found (${helperName}), and ${why} runs on one.`, fix: 'Install Python 3.11 (brew install python@3.11, or https://www.python.org/downloads/), or name yours: CUT0_PYTHON=<path to python>.' };
        if (p.failed) return { ok: false, line: `Python at ${p.file} did not answer: ${p.failed}.`, fix: `Run it by hand to see why: ${quoted(p.file)} --version` };
        return { ok: true, line: `${p.version} at ${p.file}.` };
      });
      for (const [module, pip] of modules) {
        add(`${prefix}.${module.toLowerCase()}`, pip, feature, 'optional', async () => {
          const p = await helper();
          if (!p.file || p.failed) return { ok: false, line: 'This cannot be looked up until Python above answers.', fix: 'Fix Python above, then run cut0 doctor again.' };
          if (p.modules[module] === true) return { ok: true, line: `Installed for ${p.file}.` };
          return notInstalled(p, pip);
        });
      }
    };
    const facesDir = path.join(realData, 'models', 'auraface-v1');
    pythonNeeds('faces', 'face matching', FACE_MODULES, 'face matching');
    for (const name of FACE_MODELS) {
      add(`faces.${path.parse(name).name}`, name, 'face matching', 'optional', async () => ((await isFile(at(path.join(facesDir, name))))
        ? { ok: true, line: 'In models/auraface-v1 in the data folder.' }
        : { ok: false, line: 'Not in models/auraface-v1 in the data folder.', fix: `Put the AuraFace v1 file ${name} in ${facesDir}.` }));
    }
    const visualDir = parts.siglipDir(realData);
    pythonNeeds('visual', 'visual search', VISUAL_MODULES, 'visual search');
    for (const m of VISUAL_MODELS) {
      add(`visual.${m.id}`, m.name, 'visual search', 'optional', async () => {
        for (const rel of m.any) if (await isFile(at(path.join(visualDir, rel)))) return { ok: true, line: `${rel} is in models/siglip2-so400m in the data folder.` };
        return { ok: false, line: 'Not in models/siglip2-so400m in the data folder.', fix: `Put the SigLIP 2 file ${m.any[0]}${m.any.length > 1 ? ` (or ${m.any[1]})` : ''} in ${visualDir}, under that name.` };
      });
    }

    // ---------- local clip descriptions ----------
    const vlmDir = path.join(realData, 'models', 'qwen3-vl-8b');
    add('describe.llama-mtmd-cli', 'llama-mtmd-cli', 'local clip descriptions', 'optional', async () => {
      const file = await which('llama-mtmd-cli');
      return file ? { ok: true, line: `At ${file}.` } : { ok: false, line: 'llama-mtmd-cli is not on your PATH; it runs the local model that describes clips.', fix: 'brew install llama.cpp' };
    });
    for (const name of VLM_MODELS) {
      add(`describe.${path.parse(name).name}`, name, 'local clip descriptions', 'optional', async () => ((await isFile(at(path.join(vlmDir, name))))
        ? { ok: true, line: 'In models/qwen3-vl-8b in the data folder.' }
        : { ok: false, line: 'Not in models/qwen3-vl-8b in the data folder.', fix: `Put the Qwen3-VL-8B-Instruct file ${name} in ${vlmDir}.` }));
    }

    // The cloud pass (off unless the owner turns vlm.cloud on) calls Anthropic with the key in the
    // environment, else through Claude Code (vlm.mjs).
    add('describe-cloud', 'Anthropic', 'cloud clip descriptions', 'optional', async () => {
      if (opts.noAgent) return { ok: false, line: `Clips cannot be described in the cloud: ${opts.noAgent}`, fix: 'Start cut0 with --agent claude; asking it can cost money.' };
      if (set('ANTHROPIC_API_KEY')) return { ok: true, line: 'ANTHROPIC_API_KEY is set here, and the cloud pass uses it once vlm.cloud is on.' };
      if (await which('claude')) return { ok: true, line: 'No ANTHROPIC_API_KEY here, so the cloud pass goes through Claude Code once vlm.cloud is on.' };
      return { ok: false, line: 'No ANTHROPIC_API_KEY here and no claude on your PATH, so clips cannot be described in the cloud.', fix: 'Install Claude Code (https://claude.com/claude-code) and sign in to it once: claude' };
    });

    // ---------- listen ----------
    add('listen.macos', 'macOS', 'listen', 'optional', async () => {
      const m = await macos();
      const need = LISTEN_MACOS.join('.');
      if (m.major > LISTEN_MACOS[0] || (m.major === LISTEN_MACOS[0] && m.minor >= LISTEN_MACOS[1])) return { ok: true, line: `${m.version}; listening needs ${need} or later.` };
      return { ok: false, line: `${m.version ? `This Mac runs ${m.version}` : 'This is not a Mac'}; listening needs ${need} or later.`, fix: 'Update macOS: System Settings > General > Software Update.' };
    });
    add('listen.tool', 'Capture tool', 'listen', 'optional', async () => {
      const name = `cut0-listen-${await sourceTag(parts.LISTEN_SOURCE)}`;
      if (await isFile(at(path.join(binDir, name)))) return { ok: true, line: `Built (${name} in the data folder).` };
      const t = await tools();
      if (t.swift) return { ok: true, line: 'Not built yet; cut0 builds it from tools/listen/cut0-listen.swift at the first listen.' };
      return { ok: false, line: 'Not built, and there are no developer tools to build it with.', fix: needSaid('tools').fix };
    }, d.toolsLimitMs);
    const separate = typeof opts.separate === 'string' && opts.separate ? parts.separateCommand(opts.separate, opts.separateDevice ?? 'mps') : Array.isArray(opts.separate) ? opts.separate : null;
    if (separate && separate.length < 5) {
      // A command of another shape than separateCommand's (a stand-in): cut0 does not look inside it.
      add('listen.separate', 'Separation model', 'listen', 'optional', async () => ({ ok: true, line: 'A separation command of its own was given to this daemon; cut0 doctor does not look inside it.' }));
    } else if (!separate) {
      add('listen.separate', 'Separation model', 'listen', 'optional', async () => ({
        ok: false, line: 'No folder was named for the model that splits sound into speech, music and effects; without it a listen is refused.',
        fix: 'Set the folder up as docs/how-to/listen-to-a-clip.md says, then start cut0 with --separate <folder> (and give cut0 doctor the same).',
      }));
    } else {
      const [py, , , code, weights] = separate;
      const sep = () => python(py, SEPARATE_MODULES.map(([m]) => m), true);
      add('listen.separate.python', 'Separation Python', 'listen', 'optional', async () => {
        const p = await sep();
        if (!p.file) return { ok: false, line: `There is no Python at ${py}.`, fix: `Make the environment: python3 -m venv ${quoted(path.dirname(path.dirname(py)))}` };
        if (p.failed) return { ok: false, line: `Python at ${p.file} did not answer: ${p.failed}.`, fix: `Run it by hand to see why: ${quoted(p.file)} --version` };
        return { ok: true, line: `${p.version} at ${p.file}.` };
      });
      for (const [module, pip] of SEPARATE_MODULES) {
        add(`listen.separate.${module}`, pip, 'listen', 'optional', async () => {
          const p = await sep();
          if (!p.file || p.failed) return { ok: false, line: 'This cannot be looked up until the separation Python above answers.', fix: 'Fix the separation Python above, then run cut0 doctor again.' };
          if (p.modules[module] === true) return { ok: true, line: `Installed for ${p.file}.` };
          return { ok: false, line: `Not installed for ${p.file}.`, fix: `${quoted(p.file)} -m pip install ${pip}` };
        });
      }
      add('listen.separate.code', 'Model code', 'listen', 'optional', async () => ((await isDir(code))
        ? { ok: true, line: `${code} is there.` } : { ok: false, line: `There is no folder ${code}.`, fix: `Put the Bandit-v2 code in ${code}.` }));
      add('listen.separate.weights', 'Model weights', 'listen', 'optional', async () => ((await isFile(weights))
        ? { ok: true, line: `${weights} is there.` } : { ok: false, line: `There is no file ${weights}.`, fix: `Put the model's weights at ${weights}.` }));
    }
    add('listen.chrome', 'Google Chrome', 'listen', 'optional', async () => ((await isFile(parts.CHROME))
      ? { ok: true, line: 'Installed; cut0 plays a page in a headless copy of its own when the page does not play in cut0\'s player.' }
      : { ok: false, line: 'Not in /Applications, so a page that does not play in cut0\'s own player cannot be heard.', fix: 'Install Google Chrome in /Applications.' }));

    // ---------- Ask and Agent runs, and where their model calls go ----------
    const agent = typeof opts.agent === 'string' && opts.agent ? opts.agent : 'claude';
    const agentFile = once(() => which(agent));
    add('runs.agent', 'Claude Code', 'Ask and Agent runs', 'optional', async () => {
      if (opts.noAgent) return { ok: false, line: `No Ask or Agent run can start: ${opts.noAgent}`, fix: 'Start cut0 with --agent claude; its runs can cost money.' };
      if (opts.freeAgent) return { ok: true, line: parts.FREE_LINE };
      const file = await agentFile();
      return file ? { ok: true, line: `${agent} is at ${file}. Each run goes on your own account with it, and stops at ${parts.RUN_LIMIT}.` }
        : { ok: false, line: `${agent} is not ${agent.includes('/') ? 'a program on this Mac' : 'on your PATH'}, so an Ask or Agent run cannot start.`, fix: 'Install Claude Code (https://claude.com/claude-code), or name the program: --agent <program>.' };
    });
    add('route.anthropic', 'Route anthropic', 'Ask and Agent runs', 'optional', async () => {
      const key = `ANTHROPIC_API_KEY is ${set('ANTHROPIC_API_KEY') ? 'set here and goes to runs' : 'not set here'}.`;
      if (await agentFile()) return { ok: true, line: `The default route: runs use Claude Code's own sign-in, which cut0 cannot see from outside. ${key}` };
      return { ok: false, line: `The default route needs Claude Code, which was not found. ${key}`, fix: 'Install Claude Code (https://claude.com/claude-code) and sign in to it once: claude' };
    });
    add('route.fireworks', 'Route fireworks', 'Fireworks runs', 'optional', async () => {
      const file = path.join(keyDir, parts.FIREWORKS_KEY_FILE);
      const step = `Put the key alone in ${file}, run chmod 600 ${quoted(file)}, then start cut0 again.`;
      if (opts.fireworks === true) return { ok: true, line: 'This daemon holds a Fireworks key.' };
      if (set('CUT0_FIREWORKS_KEY')) return { ok: true, line: 'CUT0_FIREWORKS_KEY is set here; a daemon started from here uses it.' };
      at(file);
      let st;
      try { st = await fsp.lstat(file); } catch { return { ok: false, line: 'No Fireworks key: CUT0_FIREWORKS_KEY is not set here and the key folder has no fireworks.key.', fix: step }; }
      if (!st.isFile()) return { ok: false, line: 'fireworks.key in the key folder is not a file, so cut0 does not use it.', fix: step };
      if (notMine(st)) return { ok: false, line: 'fireworks.key in the key folder belongs to another user, so cut0 does not use it.', fix: step };
      if ((st.mode & 0o077) !== 0) return { ok: false, line: 'fireworks.key in the key folder can be read by others, so cut0 does not use it.', fix: `chmod 600 ${quoted(file)}` };
      return { ok: true, line: 'fireworks.key is in the key folder, yours alone to read.' };
    });
    add('route.environment', 'Other routing', 'Ask and Agent runs', 'optional', async () => {
      const names = ROUTING_NAMES.filter(set);
      const managed = await isFile(parts.MANAGED_SETTINGS);
      if (!names.length && !managed) return { ok: true, line: 'Nothing else here changes where a run sends its model calls.' };
      return {
        ok: true,
        line: [names.length ? `Set here, and not given to runs, so a run does not use ${names.length === 1 ? 'it' : 'them'}: ${names.join(', ')}.` : null,
          managed ? 'Claude Code has managed settings on this Mac, which win over cut0\'s route.' : null].filter(Boolean).join(' '),
      };
    });

    // ---------- backups ----------
    const backups = path.resolve(opts.backupDir ?? parts.readRecord(keyDir)?.backups ?? path.join(realData, 'backups'));
    add('backups', 'Nightly backups', 'backups', 'main', async () => {
      const l = await log();
      let all;
      try { all = parts.listBackups(at(backups)); } catch (e) {
        if (e instanceof Limit) throw e;
        return { ok: false, line: `${backups} cannot be read (${e.code ?? e.message}).`, fix: `chmod 700 ${quoted(backups)}` };
      }
      const sameDisk = (await d.volumeOf(await nearestExisting(at(realData)))) === (await d.volumeOf(await nearestExisting(at(backups))));
      // Those of this log, the newest first, opened until one can be used. One that does not say which
      // log it is of says it in its first event.
      const mark = parts.markOf((l?.why ? null : l?.log) ?? parts.readRecord(keyDir)?.log);
      const mine = [];
      let newest = null;
      let bad = null;
      for (const b of all) {
        if (mark && b.log && b.log !== mark) continue;
        let why = b.broken ? 'the log in it does not hold together' : null;
        if (!newest && (!why || !b.log)) {
          try {
            const seen = await parts.linkBreak(at(path.join(backups, b.name)));
            if (mark && !b.log && seen.log && parts.markOf(seen.log) !== mark) continue;
            if (seen.broken) why = `the log in it does not hold together at event ${seen.broken}`;
            else if (!seen.seen && b.head) why = 'there is no event in it';
          } catch (e) { if (e instanceof Limit) throw e; why = `it does not open as a database (${String(e?.message ?? e).split('\n')[0].slice(0, 120)})`; }
        }
        mine.push(b);
        if (why) bad ??= why;
        else newest ??= b;
      }
      return parts.backupsSeen({ dir: backups, all: mine, newest, bad: newest === mine[0] ? null : bad, others: all.length - mine.length, log: l?.why ? null : l ?? { events: 0 }, own: backups === path.join(realData, 'backups'), dataDir, sameDisk });
    });

    // What the cut0 that runs keeps in memory of the films. It compares by itself; asked from outside, what it
    // found last is said. Nothing to say before the first time.
    const before = () => { try { return parts.keptSaid(at(realData)); } catch { return null; } };
    const said = opts.kept ? null : before();
    if (opts.kept || said) {
      add('kept', 'What cut0 keeps of the films', 'the films', 'main', async () => {
        const r = opts.kept ? await opts.kept() : said;
        if (!r) return { ok: true, line: 'Nothing is kept yet: it is compared with a full read once a film was opened.' };
        const of = `${r.time.slice(0, 16).replace('T', ' ')} UTC`;
        const things = (what) => what.join(', ');
        if (r.differed.length) return { ok: false, line: `Compared with a full read at ${of}, and not the same: ${things(r.differed)}. cut0 emptied it and reads it anew. The record itself was not wrong.`, fix: 'Nothing to do for the films. Pass this line on to whoever works on cut0: an event was missed there.' };
        return { ok: true, line: `Compared with a full read at ${of}: the same.${r.last ? ` It was not at ${r.last.time.slice(0, 16).replace('T', ' ')} UTC (${things(r.last.what)}), and was emptied then.` : ''}` };
      });
    }

    // ---------- the rest ----------
    add('lead-token', 'Lead token', 'agent chats', 'main', async () => {
      const file = at(path.join(realData, 'lead.token'));
      let st;
      try { st = await fsp.lstat(file); } catch { return { ok: false, state: 'not_needed', line: 'No lead.token in the data folder yet; cut0 mints it at the first start.', fix: 'Start cut0: zsh scripts/dev.zsh start' }; }
      if ((st.mode & 0o077) !== 0) return { ok: false, line: 'lead.token is in the data folder, and other users of this Mac can read it.', fix: `chmod 600 ${quoted(file)}` };
      return { ok: true, line: 'lead.token is in the data folder, yours alone to read.' };
    });
    const chats = path.resolve(opts.claudeProjects ?? parts.claudeRoot());
    add('claude-chats', 'Claude Code chats', 'Claude Code sessions', 'optional', async () => {
      if (!(await isDir(chats))) return { ok: false, line: `${chats} is not there: Claude Code has not kept a chat on this Mac, or keeps them elsewhere.`, fix: 'Use Claude Code once, or name its folder: --claude-projects <folder>.' };
      try { await fsp.access(chats, fs.constants.R_OK | fs.constants.X_OK); } catch {
        return { ok: false, line: `${chats} is there, and cut0 may not read it.`, fix: `chmod u+rx ${quoted(chats)}` };
      }
      return { ok: true, line: `${chats} is there and readable. cut0 reads a folder of it only after you turn that folder on.` };
    });
    add('keep-awake', 'caffeinate', 'keep awake', 'optional', async () => ((await isFile(parts.CAFFEINATE))
      ? { ok: true, line: `${parts.CAFFEINATE} is there; cut0 holds the Mac awake with it while a run that asks for that is going.` }
      : { ok: false, line: `${parts.CAFFEINATE} is not there, so the Mac may sleep during a long run.`, fix: 'It is part of macOS: update or repair macOS.' }));
    const agentsDir = path.resolve(opts.agentsDir ?? parts.defaultAgentsDir());
    add('service', 'Launch agent', 'the service', 'optional', async () => {
      const s = await parts.agentState(agentsDir);
      const step = ['node bin/cut0.mjs service install --data', quoted(dataDir), ...(givenKeys !== path.resolve(parts.defaultKeyDir(realData)) ? ['--keys', quoted(givenKeys)] : []),
        ...(port !== parts.DEFAULT_PORT ? ['--port', port] : [])].join(' ');
      if (s.ours) {
        const gone = await parts.agentGone(s.text);
        const a = parts.readAgent(s.text);
        if (gone) return { ok: false, line: `Installed, but ${gone}, which it starts cut0 with, is no longer there.`, fix: `Install it again, from where cut0 is now: ${parts.installCommand(s.text, { agentsDir })}` };
        return { ok: true, line: `Installed: ${s.file} starts cut0 at login, with the data folder ${a.dataDir} on port ${a.port}, and again if it crashes.` };
      }
      if (s.there) return { ok: false, line: `Not installed by cut0: ${s.file} is there and cut0 did not write it.`, fix: `Move that file away yourself, then: ${step}` };
      return { ok: false, line: 'Not installed: cut0 runs only while you have started it.', fix: step };
    });
  }

  let checks;
  try {
    const run = opts.only === 'steps' ? defs.filter((def) => STEP_NEEDS.includes(def.id)) : defs;
    checks = await Promise.all(run.map((def) => limited(def, def.ms)));
  } finally {
    stop.abort();
  }
  // What failed for a need that is there now can be tried again: said, never started from here.
  const again = [];
  if (!opts.only) {
    const row = (id) => checks.find((c) => c.id === id);
    const there = (id) => row(id)?.state === 'ready' && !row(id).timed_out;
    const failed = await within(log().then((l) => (l && !l.why ? failedFor(dbFile, parts.openToLook) : [])).catch(() => []), d.limitMs);
    for (const f of failed === SILENT ? [] : failed) {
      if (!there(f.why)) continue;
      const what = [f.n - f.scans ? plural(f.n - f.scans, 'task', 'tasks') : null, f.scans ? plural(f.scans, 'folder', 'folders') : null].filter(Boolean).join(' and ');
      const now = f.why === 'extractor' && row('extractor').found !== 'built' ? 'what it is built with is here' : NEEDS[f.why].now;
      again.push({ project: f.project, need: f.why, steps: f.n - f.scans, folders: f.scans, line: `${f.project}: ${what} failed, and ${now}.`, fix: `node bin/cut0.mjs ingest --project ${f.project} --retry-failed` });
    }
  }
  return finish(checks, { keys: keyDir, port, ...(again.length ? { again } : {}) });
}

const FEATURE_TITLE = (f) => f.charAt(0).toUpperCase() + f.slice(1);
const LABEL = { ready: 'ready', missing: 'missing', not_needed: 'not needed' };

// The list as a person reads it: what stops the start first, then each feature with its needs.
export function doctorText(r) {
  const out = ['cut0 doctor', r.line];
  const { missing, not_needed: later } = r.counts;
  const off = r.checks.filter((c) => !c.required && c.state === 'missing').length;
  if (off) out.push(`${plural(off, 'need is', 'needs are')} missing: a feature is off until ${off === 1 ? 'it is' : 'they are'} fixed.`);
  if (later) out.push(`${plural(later, 'need is', 'needs are')} not needed until you use ${later === 1 ? 'its' : 'their'} feature.`);
  if (!missing && !later) out.push('Every feature has what it needs.');
  if (r.skipped) out.push(r.skipped);
  const groups = [];
  for (const c of r.checks) {
    const title = c.required ? 'To start cut0' : FEATURE_TITLE(c.feature);
    let g = groups.find((x) => x.title === title);
    if (!g) groups.push(g = { title, rows: [] });
    g.rows.push(c);
  }
  const pad = ' '.repeat(14);
  for (const g of groups) {
    out.push('', g.title);
    for (const c of g.rows) {
      out.push(`  ${LABEL[c.state].padEnd(10)}  ${c.name}: ${c.line}${c.state === 'not_needed' ? ` Not needed until you use ${c.feature}.` : ''}`);
      if (c.fix) out.push(`${pad}Fix: ${c.fix}`);
    }
  }
  if (r.again?.length) {
    out.push('', 'To try again');
    for (const x of r.again) out.push(`  ${x.line}`, `${pad}Try again: ${x.fix}`);
  }
  return `${out.join('\n')}\n`;
}

// The same list as a read for the signed-in owner (GET /api/board/doctor, guarded by the daemon
// like every board read). The daemon gives how it was started; the list is kept for ttlMs, so a
// page that asks often starts no more programs than one ask.
export function createDoctorViews({ options, deps = {}, run = runDoctor, ttlMs = 30000 }) {
  let kept = null;
  let at = 0;
  let going = null;
  const read = () => {
    if (kept && Date.now() - at < ttlMs) return kept;
    going ??= run(options(), deps).then((r) => { kept = r; at = Date.now(); return r; }).finally(() => { going = null; });
    return going;
  };
  return { route(p) { return p === '/api/board/doctor' ? read() : undefined; } };
}
