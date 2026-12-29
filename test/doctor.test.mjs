// cut0 doctor: each need there and not there, what stops a start and what only switches a feature
// off, the exit codes and the JSON, the time limits, that nothing is changed and no secret is ever
// read or printed, and the owner's read of the same list. Every lookup is a stand-in or a folder
// made here; nothing on the Mac is removed or installed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, request, forged, board, bearer, mint, waitFor, ROOT } from './helpers.mjs';
import { runDoctor, doctorText, createDoctorViews, FACE_MODELS, VLM_MODELS, PYTHON_NEEDS_SCRIPT } from '../src/doctor.mjs';
import { whichOn, runProgram, probePort, quoted } from '../src/doctor-probes.mjs';
import { agentText, AGENT_NAME } from '../src/service.mjs';

const CLI = path.join(ROOT, 'bin', 'cut0.mjs');
const SECRETS = { lead: 'cut0_made-up-lead-token', log: 'made-up-log-key'.padEnd(64, '0'), link: 'made-up-board-link', session: 'made-up-session', managed: 'made-up-managed-value', chat: 'made-up-chat-line', anthropic: 'made-up-anthropic-key', host: 'made-up-host.example', proxy: 'made-up-proxy.example' };
const closing = [];
after(async () => { for (const f of closing.reverse()) await f(); });
// A folder of the test's, taken away at the end.
const made = (name) => { const dir = tmpDir(name); closing.push(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

const put = (file, text = '', mode = 0o600) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); fs.chmodSync(file, mode); return file; };
const hashOf = (id) => (id ? crypto.createHash('sha256').update(`made-up event ${id}`).digest('hex') : '0'.repeat(64));
function makeLog(dataDir, { events = 3, schema = 2, wal = true, file = path.join(dataDir, 'cut0.db') } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (wal) db.exec('PRAGMA journal_mode=WAL');
  db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, schema INTEGER NOT NULL, prev TEXT, hash TEXT)');
  for (let i = 1; i <= events; i++) db.prepare('INSERT INTO events (schema, prev, hash) VALUES (?, ?, ?)').run(schema, hashOf(i - 1), hashOf(i));
  db.close();
}
const listing = (dir) => fs.readdirSync(dir, { recursive: true }).sort().map((n) => {
  const p = path.join(dir, n);
  const st = fs.lstatSync(p);
  return `${n} ${st.mode} ${st.size} ${st.mtimeMs} ${st.isFile() && st.mode & 0o400 ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : ''}`;
});

// A Mac with everything cut0 needs: folders made here, and answers for the programs.
function world(name) {
  const dir = made(`doctor-${name}`);
  const w = {
    dir, data: path.join(dir, 'data'), keys: path.join(dir, 'keys'), chats: path.join(dir, 'chats'), agents: path.join(dir, 'agents'), sep: path.join(dir, 'separate'),
    programs: { ffmpeg: '/made/bin/ffmpeg', ffprobe: '/made/bin/ffprobe', swiftc: '/usr/bin/swiftc', claude: '/made/bin/claude', 'llama-mtmd-cli': '/made/bin/llama-mtmd-cli', python3: '/made/bin/python3' },
    modules: { numpy: true, cv2: true, onnxruntime: true, sentencepiece: true, PIL: true, torch: true, torchaudio: true },
    managedPython: false, env: {}, port: 'free', holder: null, freeGb: 100, asked: [],
  };
  fs.mkdirSync(w.data, { mode: 0o700 });
  fs.mkdirSync(w.keys, { mode: 0o700 });
  fs.mkdirSync(path.join(w.chats, '-made-up-folder'), { recursive: true });
  fs.mkdirSync(w.agents);
  fs.mkdirSync(path.join(w.dir, 'devtools'));
  fs.mkdirSync(path.join(w.sep, 'code'), { recursive: true });
  put(path.join(w.sep, 'weights', 'checkpoint-multi.ckpt'));
  w.programs[path.join(w.sep, '.venv', 'bin', 'python')] = path.join(w.sep, '.venv', 'bin', 'python');
  makeLog(w.data);
  w.backup = (hoursAgo, head) => {
    const file = path.join(w.data, 'backups', `cut0-${new Date(Date.now() - hoursAgo * 3600000).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-e${head}-${hashOf(1).slice(0, 8)}.db`);
    makeLog(null, { events: head, wal: false, file });
    return file;
  };
  w.lastBackup = w.backup(5, 2);
  // The doctor says when the log key cannot be read, so this one can be: that it is not is tested below.
  put(path.join(w.keys, 'log.key'), SECRETS.log);
  put(path.join(w.keys, 'head.json'), JSON.stringify({ id: 3, hash: 'a'.repeat(64) }));
  put(path.join(w.keys, 'board-link'), SECRETS.link, 0o000);
  put(path.join(w.data, 'lead.token'), SECRETS.lead, 0o000);
  for (const f of FACE_MODELS) put(path.join(w.data, 'models', 'auraface-v1', f));
  for (const f of ['tokenizer.model', 'onnx/text_model_int8.onnx', 'onnx/vision_model.onnx']) put(path.join(w.data, 'models', 'siglip2-so400m', f));
  for (const f of VLM_MODELS) put(path.join(w.data, 'models', 'qwen3-vl-8b', f));
  put(path.join(w.agents, AGENT_NAME), agentText({ node: process.execPath, port: 4901, dataDir: w.data, pathVar: '/usr/bin' }));
  w.parts = { folderHolder: async () => w.holder, CHROME: put(path.join(dir, 'chrome')), CAFFEINATE: put(path.join(dir, 'caffeinate')), MANAGED_SETTINGS: path.join(dir, 'managed-settings.json') };
  w.answers = {
    sw_vers: () => ({ code: 0, stdout: '26.1\n', stderr: '' }),
    'xcode-select': () => ({ code: 0, stdout: `${path.join(dir, 'devtools')}\n`, stderr: '' }),
    swiftc: () => ({ code: 0, stdout: 'Apple Swift version 6.2 (swiftlang)\n', stderr: '' }),
    xcrun: () => ({ code: 0, stdout: '26.0\n', stderr: '' }),
    ffmpeg: () => ({ code: 0, stdout: 'ffmpeg version 8.0 Copyright\n', stderr: '' }),
    ffprobe: () => ({ code: 0, stdout: 'ffprobe version 8.0 Copyright\n', stderr: '' }),
    python: (args) => ({ code: 0, stdout: `${JSON.stringify({ python: '3.11.9', managed: w.managedPython, modules: Object.fromEntries(args.slice(args.indexOf(PYTHON_NEEDS_SCRIPT) + 1).map((m) => [m, w.modules[m] === true])) })}\n`, stderr: '' }),
  };
  w.opts = { dataDir: w.data, keyDir: w.keys, port: 4901, claudeProjects: w.chats, agentsDir: w.agents, separate: w.sep };
  w.deps = {
    parts: w.parts, env: w.env, platform: 'darwin', nodeVersion: '24.4.0', python: () => 'python3',
    which: async (n) => w.programs[n] ?? null,
    run: async (cmd, args) => { w.asked.push([cmd, ...args]); const base = path.basename(cmd); return w.answers[/^python/.test(base) ? 'python' : base](args); },
    probePort: async () => (w.port === 'silent' ? { state: 'other', silent: true } : { state: w.port }),
    statfs: async () => ({ bavail: BigInt(Math.round(w.freeGb * 1024)), bsize: 1024n * 1024n }),
    volumeOf: async (p) => (p.includes('/backups') ? 2 : 1),
  };
  w.run = () => runDoctor(w.opts, w.deps);
  w.check = async (id) => { const r = await w.run(); return { r, c: r.checks.find((c) => c.id === id) }; };
  return w;
}

test('with everything there, every check is ready and nothing stops the start', async () => {
  const w = world('all');
  const r = await w.run();
  assert.deepEqual(r.checks.filter((c) => c.state !== 'ready').map((c) => `${c.id}: ${c.line}`), []);
  assert.equal(r.ok, true);
  assert.deepEqual(r.stops, []);
  assert.ok(r.checks.every((c) => c.fix === null && c.line));
  assert.match(doctorText(r), /Nothing stops cut0 from starting on this Mac\.\nEvery feature has what it needs\./);
  // claude is looked up, never run; a Python is only asked with the lookup script.
  assert.ok(!w.asked.some(([cmd]) => /claude|llama|chrome|caffeinate/.test(cmd)), 'asks no program it has no need to ask');
  assert.ok(w.asked.filter(([cmd]) => /python/.test(cmd)).every((a) => a[1] === '-B' && a.includes(PYTHON_NEEDS_SCRIPT)));
});

test('good backups on the disk of the data folder are ready, and the line says they do not survive that disk', async () => {
  const w = world('one-disk');
  assert.match((await w.check('backups')).c.line, /was made 5 hours ago; 1 event was written since\.$/);
  w.deps.volumeOf = async () => 1;
  const { r, c } = await w.check('backups');
  assert.equal(c.state, 'ready');
  assert.match(c.line, /so these backups do not survive it: start cut0 with --backups <folder on another disk> to make them there\.$/);
  assert.equal(r.ok, true);
});

test('a log head with nothing in it, as after a crash, stops nothing where the next start has the copy of it', async () => {
  const w = world('empty-head');
  const file = path.join(w.keys, 'head.json');
  const was = fs.readFileSync(file);
  const looks = async (head) => { fs.writeFileSync(file, head); return (await w.check('keys')).c; };
  assert.match((await looks('')).line, /cannot be read/, 'without a copy');
  fs.writeFileSync(path.join(w.keys, 'head.before.json'), was);
  assert.equal((await looks('')).state, 'ready');
  assert.equal((await looks(Buffer.alloc(80))).state, 'ready');
  assert.match((await looks('{}')).line, /cannot be read/, 'no crash writes something else');
  assert.equal(fs.readFileSync(file, 'utf8'), '{}', 'it is only looked at');
});

// Each need taken away: its state, that it stops the start or not, its line and its fix.
const STOPS = true;
const ABSENT = [
  ['node', (w) => { w.deps.nodeVersion = '20.11.0'; }, 'missing', STOPS, /This is 20\.11\.0, and cut0 needs 24 or later/, /Install Node\.js 24/],
  ['data', (w) => { w.opts.dataDir = put(path.join(w.dir, 'a-file')); }, 'missing', STOPS, /is a file, not a folder/, /--data <folder>/],
  ['data', (w) => { fs.chmodSync(w.data, 0o000); closing.push(() => fs.chmodSync(w.data, 0o700)); }, 'missing', STOPS, /is closed/, /^chmod 700 /],
  ['database', (w) => { fs.chmodSync(w.data, 0o000); closing.push(() => fs.chmodSync(w.data, 0o700)); }, 'missing', STOPS, /until the data folder above is opened/, /Fix the data folder/],
  ['keys', (w) => { fs.chmodSync(w.keys, 0o000); closing.push(() => fs.chmodSync(w.keys, 0o700)); }, 'missing', STOPS, /is closed/, /^chmod 700 /],
  ['keys', (w) => { w.opts.keyDir = put(path.join(w.dir, 'a-file')); }, 'missing', STOPS, /is a file, not a folder/, /--keys <folder>/],
  ['data', (w) => { w.deps.uid = process.getuid() + 1; }, 'missing', STOPS, /belongs to another user/, /--data <folder>/],
  ['data', (w) => { const shut = path.join(w.dir, 'shut'); fs.mkdirSync(shut, { mode: 0o500 }); w.opts.dataDir = path.join(shut, 'data'); }, 'missing', STOPS, /cannot make it/, /you can write to/],
  ['database', (w) => { fs.writeFileSync(path.join(w.data, 'cut0.db'), 'not a database at all, only some words that go on'.repeat(40)); }, 'missing', STOPS, /^cut0\.db is damaged/, /back-up-and-restore/],
  ['database', (w) => { fs.rmSync(path.join(w.data, 'cut0.db')); makeLog(w.data, { schema: 9 }); }, 'missing', STOPS, /written by a newer cut0/, /git pull/],
  ['log-version', (w) => { const db = new DatabaseSync(path.join(w.data, 'cut0.db')); db.exec("ALTER TABLE events ADD COLUMN kind TEXT DEFAULT 'project'; ALTER TABLE events ADD COLUMN actor_type TEXT; ALTER TABLE events ADD COLUMN actor_version TEXT; ALTER TABLE events ADD COLUMN payload TEXT; INSERT INTO events (schema, kind) VALUES (2, 'from_later')"); db.close(); }, 'missing', STOPS, /^The log was written by a newer cut0 than this one.* 1 event of the kind "from_later" \(first at event 4\)/, /git pull/],
  ['keys', (w) => { w.opts.keyDir = path.join(w.data, 'keys'); }, 'missing', STOPS, /each be outside the other/, /--keys <folder>/],
  ['keys', (w) => { fs.chmodSync(path.join(w.keys, 'log.key'), 0o000); }, 'missing', STOPS, /log\.key is in .* and cannot be read: .* It is not lost\./, /^chmod 600 .*log\.key$/],
  ['keys', (w) => { fs.rmSync(path.join(w.keys, 'log.key')); }, 'missing', STOPS, /chained with a key/, /--keys <folder>/],
  ['keys', (w) => { fs.rmSync(path.join(w.keys, 'head.json')); }, 'missing', STOPS, /log head .* is missing/, /--accept-log/],
  ['keys', (w) => { fs.rmSync(path.join(w.keys, 'log.key')); put(path.join(w.keys, 'log.key'), 'short'); }, 'missing', STOPS, /log\.key .* is not a key: it is 5 bytes long/, /Put log\.key back/],
  ['keys', (w) => { put(path.join(w.keys, 'head.json'), '{}'); }, 'missing', STOPS, /log head .* cannot be read/, /Put head\.json back/],
  ['keys', (w) => { put(path.join(w.keys, 'head.json'), JSON.stringify({ id: 9, hash: 'a'.repeat(64) })); }, 'missing', STOPS, /ends at event 3, and the head .* is event 9/, /newer cut0\.db first/],
  ['port', (w) => { w.port = 'other'; }, 'missing', STOPS, /Another program is answering on 4901/, /^CUT0_PORT=4902 CUT0_DATA=.* zsh scripts\/dev\.zsh start --keys /],
  ['port', (w) => { w.port = 'silent'; }, 'missing', STOPS, /did not answer/, /^CUT0_PORT=4902 CUT0_DATA=/],
  ['port', (w) => { w.port = 'cut0'; }, 'missing', STOPS, /A cut0 with another data folder is answering on 4901/, /^CUT0_PORT=4902 CUT0_DATA=/],
  ['port', (w) => { w.holder = { pid: 77, port: 4950, state: 'up' }; }, 'missing', STOPS, /cut0 \(process 77\) is already running on this data folder, on port 4950/, /CUT0_PORT=4950 zsh scripts\/dev\.zsh stop$/],
  ['port', (w) => { w.opts.port = 70000; }, 'missing', STOPS, /70000 is not a port/, /--port/],
  ['ffmpeg', (w) => { delete w.programs.ffmpeg; }, 'missing', false, /Not on your PATH/, /^brew install ffmpeg$/],
  ['ffprobe', (w) => { w.answers.ffprobe = () => ({ code: 1, stdout: '', stderr: 'broken' }); }, 'missing', false, /did not answer with its version/, /^brew reinstall ffmpeg$/],
  ['disk', (w) => { w.freeGb = 4.97; }, 'missing', false, /Only 4\.9 GB free .* Under 5 GB/, /Free some space/],
  ['macos', (w) => { w.answers.sw_vers = () => ({ code: 0, stdout: '15.6\n', stderr: '' }); }, 'missing', false, /runs 15\.6; .* needs 26 or later/, /Software Update/],
  ['tools', (w) => { w.answers['xcode-select'] = () => ({ code: 2, stdout: '', stderr: 'error: unable' }); }, 'missing', false, /Neither Xcode nor the Command Line Tools/, /^xcode-select --install$/],
  ['tools', (w) => { w.answers.xcrun = () => ({ code: 0, stdout: '15.5\n', stderr: '' }); }, 'missing', false, /macOS 15\.5 SDK; .* needs the macOS 26 SDK/, /Update Xcode/],
  ['extractor', (w) => { w.answers['xcode-select'] = () => ({ code: 2, stdout: '', stderr: '' }); }, 'missing', false, /cannot be built here/, /Developer tools above/],
  ['faces.python', (w) => { delete w.programs.python3; }, 'not_needed', false, /No Python was found/, /brew install python@3\.11/],
  ['faces.python', (w) => { w.answers.python = () => ({ code: 1, stdout: '', stderr: 'no' }); }, 'not_needed', false, /ended with code 1/, /python3 --version/],
  ['faces.numpy', (w) => { w.modules.numpy = false; }, 'not_needed', false, /Not installed for \/made\/bin\/python3/, /^\/made\/bin\/python3 -m pip install numpy$/],
  ['faces.cv2', (w) => { w.modules.cv2 = false; }, 'not_needed', false, /Not installed/, /pip install opencv-python$/],
  ['faces.onnxruntime', (w) => { w.modules.onnxruntime = false; }, 'not_needed', false, /Not installed/, /pip install onnxruntime$/],
  ['faces.scrfd_10g_bnkps', (w) => { fs.rmSync(path.join(w.data, 'models', 'auraface-v1', FACE_MODELS[0])); }, 'not_needed', false, /models\/auraface-v1/, /scrfd_10g_bnkps\.onnx/],
  ['faces.glintr100', (w) => { fs.rmSync(path.join(w.data, 'models', 'auraface-v1', FACE_MODELS[1])); }, 'not_needed', false, /models\/auraface-v1/, /glintr100\.onnx/],
  ['visual.python', (w) => { delete w.programs.python3; }, 'not_needed', false, /visual search runs on one/, /CUT0_PYTHON/],
  ['visual.numpy', (w) => { w.modules.numpy = false; }, 'not_needed', false, /Not installed/, /pip install numpy$/],
  ['visual.cv2', (w) => { w.modules.cv2 = false; }, 'not_needed', false, /Not installed/, /pip install opencv-python$/],
  ['visual.onnxruntime', (w) => { w.modules.onnxruntime = false; }, 'not_needed', false, /Not installed/, /pip install onnxruntime$/],
  ['visual.sentencepiece', (w) => { w.modules.sentencepiece = false; }, 'not_needed', false, /Not installed/, /pip install sentencepiece$/],
  ['visual.pil', (w) => { w.modules.PIL = false; }, 'not_needed', false, /Not installed/, /pip install pillow$/],
  ['visual.tokenizer', (w) => { fs.rmSync(path.join(w.data, 'models', 'siglip2-so400m', 'tokenizer.model')); }, 'not_needed', false, /siglip2-so400m/, /tokenizer\.model/],
  ['visual.text-model', (w) => { fs.rmSync(path.join(w.data, 'models', 'siglip2-so400m', 'onnx', 'text_model_int8.onnx')); }, 'not_needed', false, /siglip2-so400m/, /text_model/],
  ['visual.vision-model', (w) => { fs.rmSync(path.join(w.data, 'models', 'siglip2-so400m', 'onnx', 'vision_model.onnx')); }, 'not_needed', false, /siglip2-so400m/, /vision_model/],
  ['describe.llama-mtmd-cli', (w) => { delete w.programs['llama-mtmd-cli']; }, 'not_needed', false, /not on your PATH/, /^brew install llama\.cpp$/],
  ['describe.Qwen3-VL-8B-Instruct-Q4_K_M', (w) => { fs.rmSync(path.join(w.data, 'models', 'qwen3-vl-8b', VLM_MODELS[0])); }, 'not_needed', false, /qwen3-vl-8b/, /Q4_K_M\.gguf/],
  ['describe.mmproj-F16', (w) => { fs.rmSync(path.join(w.data, 'models', 'qwen3-vl-8b', VLM_MODELS[1])); }, 'not_needed', false, /qwen3-vl-8b/, /mmproj-F16\.gguf/],
  ['describe-cloud', (w) => { delete w.programs.claude; }, 'not_needed', false, /No ANTHROPIC_API_KEY here and no claude/, /Install Claude Code/],
  ['listen.macos', (w) => { w.answers.sw_vers = () => ({ code: 0, stdout: '14.1\n', stderr: '' }); }, 'not_needed', false, /needs 14\.2 or later/, /Software Update/],
  ['listen.tool', (w) => { w.answers['xcode-select'] = () => ({ code: 2, stdout: '', stderr: '' }); }, 'not_needed', false, /no developer tools/, /^xcode-select --install$/],
  ['listen.separate', (w) => { delete w.opts.separate; }, 'not_needed', false, /No folder was named/, /--separate <folder>/],
  ['listen.separate.python', (w) => { delete w.programs[path.join(w.sep, '.venv', 'bin', 'python')]; }, 'not_needed', false, /There is no Python at/, /python3 -m venv .*\.venv$/],
  ['listen.separate.torch', (w) => { w.modules.torch = false; }, 'not_needed', false, /Not installed for .*\.venv/, /pip install torch$/],
  ['listen.separate.torchaudio', (w) => { w.modules.torchaudio = false; }, 'not_needed', false, /Not installed/, /pip install torchaudio$/],
  ['listen.separate.numpy', (w) => { w.modules.numpy = false; }, 'not_needed', false, /Not installed/, /pip install numpy$/],
  ['listen.separate.code', (w) => { fs.rmdirSync(path.join(w.sep, 'code')); }, 'not_needed', false, /no folder/, /Bandit-v2/],
  ['listen.separate.weights', (w) => { fs.rmSync(path.join(w.sep, 'weights', 'checkpoint-multi.ckpt')); }, 'not_needed', false, /no file/, /weights/],
  ['listen.chrome', (w) => { fs.rmSync(w.parts.CHROME); }, 'not_needed', false, /Not in \/Applications/, /Install Google Chrome/],
  ['runs.agent', (w) => { delete w.programs.claude; }, 'not_needed', false, /not on your PATH/, /Install Claude Code/],
  ['route.anthropic', (w) => { delete w.programs.claude; }, 'not_needed', false, /needs Claude Code/, /sign in/],
  ['backups', (w) => { fs.rmSync(w.lastBackup); }, 'missing', false, /There is no backup in .*\/backups: 3 events of the log are kept in this data folder only\./, /^With cut0 running: node bin\/cut0\.mjs backup --data /],
  ['backups', (w) => { fs.rmSync(w.lastBackup); w.backup(75, 2); }, 'missing', false, /^The newest of 1 in .* was made 3 days ago; 1 event was written since\.$/, /makes up for a night it missed/],
  ['backups', (w) => { fs.rmSync(w.lastBackup); w.opts.backupDir = path.join(w.dir, 'elsewhere', 'backups'); }, 'missing', false, /There is no backup in .*\/elsewhere\/backups.* on a disk you take away, connect it\./, /cut0\.mjs backup/],
  ['backups', (w) => { fs.rmSync(w.lastBackup); fs.writeFileSync(path.join(w.data, 'cut0.db'), 'not a database at all, only some words that go on'.repeat(40)); }, 'missing', null, /no backup in .* and cut0\.db cannot be read/, /--backups <folder>/],
  ['backups', (w) => { const b = path.join(w.data, 'backups'); fs.chmodSync(b, 0o000); closing.push(() => fs.chmodSync(b, 0o700)); }, 'missing', false, /backups cannot be read \(EACCES\)/, /^chmod 700 /],
  ['backups', (w) => { fs.rmSync(w.lastBackup); for (const f of fs.readdirSync(w.data)) if (f.startsWith('cut0.db')) fs.rmSync(path.join(w.data, f)); fs.rmSync(path.join(w.keys, 'log.key')); }, 'not_needed', false, /nothing in the log to back up/, /backs up the database every night/],
  ['backups', (w) => { w.deps.volumeOf = async () => 1; fs.rmSync(w.lastBackup); w.backup(75, 2); }, 'missing', false, /3 days ago; 1 event was written since\. That is the disk the data folder is on, so these backups do not survive it: start cut0 with --backups <folder on another disk>/, /cut0\.mjs backup/],
  ['kept', (w) => { put(path.join(w.data, 'kept.json'), JSON.stringify({ time: '2031-02-03T04:05:06.000Z', compared: 7, differed: ['made up', 'made up too'], last: null })); }, 'missing', false, /^Compared with a full read at 2031-02-03 04:05 UTC, and not the same: made up, made up too\. cut0 emptied it and reads it anew\./, /^Nothing to do for the films\./],
  ['lead-token', (w) => { fs.rmSync(path.join(w.data, 'lead.token')); }, 'not_needed', false, /mints it at the first start/, /dev\.zsh start/],
  ['lead-token', (w) => { fs.chmodSync(path.join(w.data, 'lead.token'), 0o044); }, 'missing', false, /other users of this Mac can read it/, /^chmod 600 /],
  ['claude-chats', (w) => { w.opts.claudeProjects = path.join(w.dir, 'nowhere'); }, 'not_needed', false, /is not there/, /--claude-projects/],
  ['claude-chats', (w) => { fs.chmodSync(w.chats, 0o000); closing.push(() => fs.chmodSync(w.chats, 0o700)); }, 'not_needed', false, /may not read it/, /^chmod u\+rx /],
  ['keep-awake', (w) => { fs.rmSync(w.parts.CAFFEINATE); }, 'not_needed', false, /not there/, /part of macOS/],
  ['service', (w) => { fs.rmSync(path.join(w.agents, AGENT_NAME)); }, 'not_needed', false, /Not installed: cut0 runs only while/, /^node bin\/cut0\.mjs service install --data .* --keys .* --port 4901$/],
  ['service', (w) => { put(path.join(w.agents, AGENT_NAME), '<plist/>'); }, 'not_needed', false, /cut0 did not write it/, /Move that file away yourself/],
  ['service', (w) => { put(path.join(w.agents, AGENT_NAME), agentText({ node: '/made/up/node', port: 4901, dataDir: w.data, pathVar: '/usr/bin' })); }, 'not_needed', false, /\/made\/up\/node, .* is no longer there/, /Install it again/],
];
test('each need taken away gives its state, its line and its fix, and stops the start only when it is needed to start', async (t) => {
  for (const [id, take, state, stops, line, fix] of ABSENT) {
    await t.test(`${id}: ${String(line).slice(1, 45)}`, async () => {
      const w = world('absent');
      take(w);
      const { r, c } = await w.check(id);
      assert.ok(c, `there is a check ${id}`);
      assert.equal(c.state, state, c.line);
      assert.match(c.line, line);
      assert.match(c.fix, fix);
      assert.equal(c.required, stops === STOPS);
      // null: the same fault also stops the start, in a check of its own.
      if (stops !== null) assert.equal(r.ok, !stops, `stops: ${r.stops}`);
      if (stops) assert.ok(r.stops.includes(id));
    });
  }
  const all = (await world('ids').run()).checks.map((c) => c.id);
  const covered = new Set(ABSENT.map(([id]) => id));
  assert.deepEqual(all.filter((id) => !covered.has(id)), ['route.environment'], 'every check that can be missing is taken away here');
});

test('a new Mac with nothing of cut0 yet can start, and a made folder is named by the path it will have', async () => {
  const w = world('new');
  const link = path.join(w.dir, 'link');
  fs.mkdirSync(path.join(w.dir, 'real'));
  fs.symlinkSync(path.join(w.dir, 'real'), link);
  const { defaultKeyDir } = await import('../src/daemon.mjs');
  const r = await runDoctor({ ...w.opts, dataDir: path.join(link, 'data'), keyDir: undefined }, { ...w.deps, parts: { ...w.parts, defaultKeyDir: (d) => path.join(w.dir, 'library', path.basename(defaultKeyDir(d))) } });
  assert.equal(r.ok, true);
  assert.equal(r.keys, path.join(w.dir, 'library', path.basename(defaultKeyDir(path.join(w.dir, 'real', 'data')))));
  for (const id of ['data', 'database', 'keys']) assert.match(r.checks.find((c) => c.id === id).line, /first start/);
  assert.ok(!fs.existsSync(path.join(link, 'data')) && !fs.existsSync(path.join(w.dir, 'library')), 'nothing was made');
});

test('the stand-ins Apple puts in /usr/bin are never run when there are no developer tools', async () => {
  const w = world('stand-ins');
  w.answers['xcode-select'] = () => ({ code: 2, stdout: '', stderr: '' });
  w.programs.python3 = '/usr/bin/python3';
  const { c } = await w.check('faces.python');
  assert.match(c.line, /No Python was found/);
  assert.ok(!w.asked.some(([cmd]) => ['/usr/bin/swiftc', '/usr/bin/python3', '/usr/bin/xcrun'].includes(cmd)), JSON.stringify(w.asked));
});

test('a Python that pip refuses gets a virtual environment in its fix, and a path with a space is quoted', async () => {
  const w = world('managed');
  w.managedPython = true;
  w.modules.cv2 = false;
  const { c } = await w.check('faces.cv2');
  assert.equal(c.fix, `/made/bin/python3 -m venv ${w.dir}/cut0-python && ${w.dir}/cut0-python/bin/python -m pip install opencv-python`);
  assert.match(c.line, new RegExp(`start cut0, .* with CUT0_PYTHON=${w.dir}/cut0-python/bin/python set`), 'the fix is the command alone, so it can be pasted');
  w.managedPython = false;
  w.programs.python3 = '/made up/bin/python3';
  assert.equal((await w.check('faces.cv2')).c.fix, "'/made up/bin/python3' -m pip install opencv-python");
  assert.equal(quoted("it's here"), "'it'\\''s here'");
});

test('the real Python lookup says which modules are there without importing them', async (t) => {
  const py = await whichOn('python3');
  if (!py || (py === '/usr/bin/python3' && !fs.existsSync('/Library/Developer/CommandLineTools') && !fs.existsSync('/Applications/Xcode.app'))) return t.skip('no Python here');
  const r = await runProgram(py, ['-B', PYTHON_NEEDS_SCRIPT, 'json', 'made_up_module'], { timeoutMs: 20000 });
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.modules, { json: true, made_up_module: false });
  assert.match(out.python, /^3\.\d+\.\d+$/);
  assert.equal(typeof out.managed, 'boolean');
});

test('the doctor loads, and says Node is too old, on a Node that cannot load the engine', async () => {
  const w = world('old-node');
  w.deps.nodeVersion = '18.2.0';
  const r = await w.run();
  assert.deepEqual(r.checks.map((c) => c.id), ['node']);
  assert.match(r.skipped, /need Node\.js 24: they were not run/);
  assert.match(doctorText(r), /missing +Node\.js: This is 18\.2\.0/);
  // What is imported before that check is Node's own, and not the modules an old Node lacks.
  for (const f of ['bin/cut0.mjs', 'src/cli-said.mjs', 'src/cli-options.mjs', 'src/usual-data.mjs', 'src/doctor.mjs', 'src/doctor-probes.mjs', 'src/loopback.mjs', 'src/needs.mjs']) {
    const from = [...fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
    assert.ok(from.every((m) => (m.startsWith('node:') && m !== 'node:sqlite') || ['./doctor-probes.mjs', './loopback.mjs', './needs.mjs', './cli-said.mjs', './usual-data.mjs', '../src/cli-said.mjs', '../src/cli-options.mjs', '../src/usual-data.mjs'].includes(m)), `${f}: ${from}`);
  }
});

test('the list as JSON: the same keys for every check', async () => {
  const w = world('shape');
  delete w.programs.ffmpeg;
  delete w.programs.claude;
  const r = JSON.parse(JSON.stringify(await w.run()));
  assert.deepEqual(Object.keys(r), ['ok', 'line', 'stops', 'counts', 'data', 'keys', 'port', 'checks']);
  assert.equal(r.counts.ready + r.counts.missing + r.counts.not_needed, r.checks.length);
  assert.equal(new Set(r.checks.map((c) => c.id)).size, r.checks.length, 'ids are unique');
  for (const c of r.checks) {
    assert.deepEqual(Object.keys(c).filter((k) => !['found', 'timed_out', 'say'].includes(k)), ['id', 'name', 'feature', 'required', 'state', 'line', 'fix'], c.id);
    // The few words a step of ingest says, for a miss of a need ingest has, and for no other.
    assert.equal(typeof c.say === 'string', c.id === 'ffmpeg', c.id);
    assert.ok(['ready', 'missing', 'not_needed'].includes(c.state));
    assert.equal(c.feature === null, c.required, c.id);
    assert.equal(c.fix === null, c.state === 'ready', c.id);
    assert.ok(!c.line.includes('\n') && !/\u2014/.test(c.line + (c.fix ?? '')), c.id);
  }
  const text = doctorText(r);
  assert.match(text, /1 need is missing: a feature is off until it is fixed\./);
  assert.match(text, /3 needs are not needed until you use their feature\./);
  assert.match(text, /not needed +Claude Code: claude is not on your PATH, .* Not needed until you use Ask and Agent runs\.\n +Fix: Install Claude Code/);
});

test('no key, token, link, address or chat is ever opened or printed', async () => {
  const w = world('secrets');
  put(w.parts.MANAGED_SETTINGS, SECRETS.managed, 0o000);
  put(path.join(w.keys, 'session'), SECRETS.session, 0o000);
  put(path.join(w.chats, '-made-up-folder', `${SECRETS.chat}.jsonl`), SECRETS.chat, 0o000);
  Object.assign(w.env, { ANTHROPIC_API_KEY: SECRETS.anthropic, ANTHROPIC_BASE_URL: `https://name:pass@${SECRETS.host}/v1`, HTTPS_PROXY: `http://${SECRETS.proxy}:8080`, PATH: '/usr/bin:/bin' });
  const opened = [];
  const ways = [[fs, 'readFileSync'], [fs, 'openSync'], [fs, 'createReadStream'], [fsp, 'readFile'], [fsp, 'open']].map(([o, name]) => [o, name, o[name]]);
  for (const [o, name, was] of ways) o[name] = function (file, ...rest) { opened.push(String(file)); return was.call(this, file, ...rest); };
  let r;
  try { r = await w.run(); } finally { for (const [o, name, was] of ways) o[name] = was; }
  assert.ok(opened.some((f) => f.endsWith('head.json')), 'what is opened is seen');
  assert.deepEqual(opened.filter((f) => f.endsWith('log.key')), []);
  const all = `${JSON.stringify(r)}\n${doctorText(r)}`;
  for (const [k, v] of Object.entries(SECRETS)) assert.ok(!all.includes(v), `${k} is not in the output`);
  // Names only: what is set is said. The other files are mode 000, so a check that opened one would say so.
  const line = (id) => r.checks.find((c) => c.id === id).line;
  assert.match(line('route.environment'), /ANTHROPIC_BASE_URL, HTTPS_PROXY.*managed settings/);
  assert.match(line('route.anthropic'), /ANTHROPIC_API_KEY is set here/);
  assert.equal(r.checks.filter((c) => c.state !== 'ready').length, 0);
  // The same through the command, with the files readable: still nothing of them.
  for (const f of [path.join(w.keys, 'log.key'), path.join(w.keys, 'board-link'), path.join(w.keys, 'session'), path.join(w.data, 'lead.token')]) fs.chmodSync(f, 0o600);
  for (const json of [[], ['--json']]) {
    const out = await cli(w, json, { ANTHROPIC_API_KEY: SECRETS.anthropic, ANTHROPIC_BASE_URL: `https://${SECRETS.host}` });
    assert.equal(out.code, 0, out.stdout + out.stderr);
    for (const [k, v] of Object.entries(SECRETS)) assert.ok(!(out.stdout + out.stderr).includes(v), `${k} is not in the command's output`);
  }
});

// The real command, with every folder it can be pointed at made here, a home folder of its own and
// a PATH that holds nothing of this shell's.
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
async function cli(w, args = [], env = {}) {
  const port = args.includes('--port') ? [] : ['--port', String(await freePort())];
  const home = path.join(w.dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, 'doctor', '--data', w.data, '--keys', w.keys, '--claude-projects', w.chats, '--agents', w.agents, ...port, ...args],
      { env: { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: process.env.TMPDIR ?? '/tmp', ...env } },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
}

test('the command ends 0 when nothing stops the start and 1 when something does, and changes nothing', async () => {
  const w = world('command');
  const before = listing(w.dir);
  const ok = await cli(w, ['--json']);
  assert.equal(ok.code, 0, ok.stderr);
  const r = JSON.parse(ok.stdout);
  assert.equal(r.ok, true);
  assert.equal(r.checks.find((c) => c.id === 'ffmpeg').state, 'missing', 'a missing feature does not stop the start');
  const text = await cli(w);
  assert.equal(text.code, 0);
  assert.match(text.stdout, /^cut0 doctor\nNothing stops cut0 from starting/);
  fs.rmdirSync(path.join(w.dir, 'home'));
  assert.deepEqual(listing(w.dir), before, 'no folder or file was made or changed');

  const other = http.createServer((req, res) => res.end('something else')).listen(0, '127.0.0.1');
  await new Promise((resolve) => other.once('listening', resolve));
  const taken = await cli(w, ['--port', String(other.address().port)]);
  other.close();
  assert.equal(taken.code, 1);
  assert.match(taken.stdout, /cut0 cannot start yet: 1 thing to fix first\.[\s\S]*missing +Port: Another program is answering/);
  fs.rmSync(path.join(w.keys, 'log.key'), { force: true });
  assert.equal((await cli(w, ['--json'])).code, 1);
  for (const [args, want] of [[['--port', 'x'], /--port x is not a port/], [['--cache'], /--cache needs a value/]]) {
    const bad = await cli(w, args);
    assert.equal(bad.code, 2);
    assert.match(bad.stderr, want);
  }
});

test('the programs it asks are given none of the keys and tokens this shell has', async () => {
  const before = { ...process.env };
  Object.assign(process.env, { ANTHROPIC_API_KEY: SECRETS.anthropic, MADE_UP_TOKEN: SECRETS.session, HTTPS_PROXY: `http://${SECRETS.proxy}` });
  try {
    const r = await runProgram('/usr/bin/env', []);
    assert.match(r.stdout, /^PATH=/m);
    for (const [k, v] of Object.entries(SECRETS)) assert.ok(!r.stdout.includes(v), k);
  } finally { for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]; Object.assign(process.env, before); }
});

test('a check that gets no answer says so when its time is out, and leaves no program running', async () => {
  const w = world('slow');
  w.deps.limitMs = 1500;
  w.deps.toolsLimitMs = 1500;
  // One lookup that never answers, and one real program that never ends and has started another.
  w.deps.probePort = () => new Promise(() => {});
  const slow = put(path.join(w.dir, 'slow ffmpeg'), '#!/bin/sh\necho $$ > "$0.pid"\nsleep 60 &\necho $! >> "$0.pid"\nwait\n', 0o700);
  w.programs.ffmpeg = slow;
  const made = w.deps.run;
  w.deps.run = (cmd, args, o) => (cmd === slow ? runProgram(cmd, args, o) : path.basename(cmd) === 'swiftc' ? new Promise(() => {}) : made(cmd, args, o));
  const t0 = Date.now();
  const r = await w.run();
  assert.ok(Date.now() - t0 < 10000, `${Date.now() - t0} ms`);
  for (const id of ['port', 'ffmpeg', 'tools']) {
    const c = r.checks.find((x) => x.id === id);
    assert.equal(c.timed_out, true, id);
    assert.equal(c.state, 'missing', id);
    assert.match(c.line, /did not (finish|answer) within 1\.5 s, so cut0 cannot say/, id);
  }
  assert.deepEqual(r.stops, ['port'], 'a start need that could not be confirmed stops the start');
  assert.equal(r.checks.find((c) => c.id === 'ffprobe').state, 'ready', 'the others are not held up');
  const pids = fs.readFileSync(`${slow}.pid`, 'utf8').trim().split('\n').map(Number);
  assert.equal(pids.length, 2);
  await waitFor(() => pids.every((pid) => { try { process.kill(pid, 0); return false; } catch { return true; } }), { timeoutMs: 5000 });
});

test('a data folder on a disk that does not answer is asked once, and every check in it says so', async () => {
  const w = world('gone');
  let asked = 0;
  w.deps.limitMs = 1500;
  w.deps.realpath = (p) => { if (p === w.data) { asked += 1; return new Promise(() => {}); } return fs.promises.realpath(p); };
  const r = await w.run();
  assert.equal(asked, 1);
  for (const id of ['data', 'database', 'disk', 'faces.glintr100', 'visual.tokenizer', 'lead-token']) {
    const c = r.checks.find((x) => x.id === id);
    assert.equal(c.timed_out, true, id);
    assert.match(c.line, /data did not answer within 1\.5 s/, id);
    assert.match(c.fix, /disk/, id);
  }
  assert.equal(r.checks.find((c) => c.id === 'ffmpeg').state, 'ready');
});

test('the database is read without changing the data folder, and its newest event is seen while it is open', async () => {
  const w = world('db');
  const before = listing(w.data);
  const { c } = await w.check('database');
  assert.match(c.line, /3 events/);
  assert.deepEqual(listing(w.data), before, 'no side file was made');
  // Of a folder of one's own that is not open to write: cut0 opens it at its start, so nothing stops.
  fs.chmodSync(w.data, 0o500);
  try { assert.equal((await w.run()).ok, true); } finally { fs.chmodSync(w.data, 0o700); }
  const db = new DatabaseSync(path.join(w.data, 'cut0.db'));
  closing.push(() => { if (db.isOpen) db.close(); });
  db.prepare('INSERT INTO events (schema) VALUES (2)').run();
  const open = listing(w.data).filter((l) => !l.startsWith('cut0.db-shm'));
  assert.match((await w.check('database')).c.line, /4 events/);
  assert.deepEqual(listing(w.data).filter((l) => !l.startsWith('cut0.db-shm')), open, 'the database and its log are as they were');
  db.close();
});

test('the extractor and the capture tool are found built, in the data folder or a shared cache', async () => {
  const w = world('built');
  const tag = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex').slice(0, 12);
  const name = `cut0-extract-${tag('native/cut0-extract.swift')}`;
  assert.match((await w.check('extractor')).c.line, /Not built yet; cut0 builds it/);
  w.env.CUT0_EXTRACT_CACHE = path.join(w.dir, 'cache');
  put(path.join(w.dir, 'cache', name));
  assert.match((await w.check('extractor')).c.line, /A built copy is in/);
  put(path.join(w.data, 'bin', name));
  put(path.join(w.data, 'bin', `cut0-listen-${tag('tools/listen/cut0-listen.swift')}`));
  w.answers['xcode-select'] = () => ({ code: 2, stdout: '', stderr: '' });
  assert.match((await w.check('extractor')).c.line, /^Built/, 'built is enough: no tools are needed');
  assert.match((await w.check('listen.tool')).c.line, /^Built/);
});

test('the lookups: a program on a PATH, a program\'s answer, and what is on a port', async () => {
  const dir = made('doctor-probes');
  const file = put(path.join(dir, 'bin', 'tool'), '#!/bin/sh\necho "answer $1"\n', 0o700);
  put(path.join(dir, 'other', 'tool'), 'not runnable', 0o600);
  assert.equal(await whichOn('tool', `${dir}/other:relative:${dir}/bin`), file);
  assert.equal(await whichOn('tool', `${dir}/other`), null);
  assert.equal(await whichOn(file, ''), file);
  assert.deepEqual(await runProgram(file, ['made-up']), { code: 0, stdout: 'answer made-up\n', stderr: '' });
  assert.deepEqual(await runProgram(path.join(dir, 'nothing')), { missing: true });

  const free = await freePort();
  assert.deepEqual(await probePort(free), { state: 'free' });
  const plain = http.createServer((req, res) => { res.statusCode = 401; res.setHeader('www-authenticate', 'Basic realm="other"'); res.end(); }).listen(0, '127.0.0.1');
  const mute = net.createServer(() => {}).listen(0, '127.0.0.1');
  closing.push(() => new Promise((resolve) => plain.close(resolve)), () => mute.close());
  await Promise.all([plain, mute].map((s) => (s.listening ? null : new Promise((resolve) => s.once('listening', resolve)))));
  assert.deepEqual(await probePort(plain.address().port), { state: 'other' });
  assert.deepEqual(await probePort(mute.address().port, { timeoutMs: 300 }), { state: 'other', silent: true });
});

test('the owner reads the same list from the daemon, guarded like every board read', async () => {
  const w = world('owner');
  const dataDir = path.join(w.dir, 'live');
  const d = await startTestDaemon('doctor-owner', {
    dataDir, binDir: path.join(w.dir, 'bin'), claudeProjects: w.chats,
    doctor: { options: { agentsDir: w.agents }, deps: { ...w.deps, probePort: () => assert.fail('the daemon does not ask its own port') } },
  });
  let stopped = false;
  closing.push(async () => { if (!stopped) await d.stop(); });
  const url = (p) => `http://127.0.0.1:${d.port}${p}`;
  const lane = await mint(d, 'lane-doctor', ['read', 'propose', 'post', 'export']);
  const r = await request(url('/api/board/doctor'), { headers: board(d) });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(Object.keys(r.json), ['ok', 'line', 'stops', 'counts', 'data', 'keys', 'port', 'checks']);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.port, d.port);
  assert.match(r.json.checks.find((c) => c.id === 'port').line, /this is the daemon you asked/);
  assert.match(r.json.checks.find((c) => c.id === 'database').line, /cut0\.db opens read-only/);
  assert.equal(r.json.checks.find((c) => c.id === 'lead-token').state, 'ready');
  for (const secret of [d.leadToken, d.ownerSession, lane]) assert.ok(secret && !r.text.includes(secret));
  // The same answers as another board read, whoever asks.
  const asks = {
    'no session': { headers: forged(d) },
    'a wrong session': { headers: { ...forged(d), 'x-cut0-session': 'A'.repeat(43) } },
    'a lane token': { headers: bearer(lane) },
    'the lead token': { headers: bearer(d.leadToken) },
    'another site': { headers: { ...board(d), 'sec-fetch-site': 'cross-site' } },
    'another host': { headers: { ...board(d), host: `127.0.0.1:${d.port}` } },
    'a post': { method: 'POST', body: {}, headers: board(d) },
    head: { method: 'HEAD', headers: board(d) },
  };
  const want = { 'no session': 401, 'a wrong session': 401, 'a lane token': 403, 'the lead token': 403, 'another site': 403, 'another host': 403, 'a post': 405, head: 200 };
  for (const [who, ask] of Object.entries(asks)) {
    const mine = await request(url('/api/board/doctor'), ask);
    const theirs = await request(url('/api/board/state'), ask);
    assert.equal(mine.status, want[who], who);
    assert.equal(mine.status, theirs.status, who);
    if (mine.status !== 200) assert.equal(mine.text, theirs.text, who);
  }
  // Seen from outside, it is cut0 on its port; stopped, its own database and keys are in order.
  assert.deepEqual(await probePort(d.port), { state: 'cut0' });
  await d.stop();
  stopped = true;
  fs.chmodSync(dataDir, 0o500);
  const now = await runDoctor({ ...w.opts, dataDir, keyDir: `${dataDir}-keys` }, w.deps);
  assert.equal(now.ok, true, JSON.stringify(now.stops));
  assert.match(now.checks.find((c) => c.id === 'keys').line, /holds the log key/);
  // And the daemon does start on that folder, as the doctor says.
  const next = await startTestDaemon('doctor-owner', { dataDir, binDir: path.join(w.dir, 'bin'), claudeProjects: w.chats });
  await next.stop();
  assert.equal(fs.statSync(dataDir).mode & 0o777, 0o700);
});

test('what cut0 keeps of the films: the doctor says what the cut0 that runs found last, and that one compares when asked', async () => {
  const w = world('kept');
  assert.equal((await w.check('kept')).c, undefined, 'nothing was compared yet, so nothing is said');
  const last = { time: '2031-02-01T01:02:03.000Z', what: ['made up'] };
  put(path.join(w.data, 'kept.json'), JSON.stringify({ time: '2031-02-03T04:05:06.000Z', compared: 7, differed: [], last }));
  const { r, c } = await w.check('kept');
  assert.equal(c.state, 'ready');
  assert.equal(c.line, 'Compared with a full read at 2031-02-03 04:05 UTC: the same. It was not at 2031-02-01 01:02 UTC (made up), and was emptied then.');
  assert.match(doctorText(r), /What cut0 keeps of the films: Compared with a full read/);
  let asked = 0;
  w.opts.kept = async () => { asked++; return { time: '2031-03-03T04:05:06.000Z', compared: 7, differed: ['made up too'], last: null }; };
  const live = await w.check('kept');
  assert.equal(asked, 1);
  assert.match(live.c.line, /2031-03-03 04:05 UTC, and not the same: made up too\./);
  assert.equal(live.r.ok, true, 'it does not stop a start');
  w.opts.kept = async () => null;
  assert.equal((await w.check('kept')).c.state, 'ready');
});

test('the owner\'s read is kept for a while, and callers that arrive together share one run', async () => {
  let runs = 0;
  const views = createDoctorViews({ options: () => ({ n: ++runs }), run: async (o) => o, ttlMs: 200 });
  assert.equal(views.route('/api/board/other'), undefined);
  const [a, b] = await Promise.all([views.route('/api/board/doctor'), views.route('/api/board/doctor')]);
  assert.equal(a, b);
  assert.equal(await views.route('/api/board/doctor'), a);
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.deepEqual(await views.route('/api/board/doctor'), { n: 2 });
  let fail = true;
  const shaky = createDoctorViews({ options: () => ({}), run: async () => { if (fail) throw new Error('made up'); return { ok: true }; } });
  await assert.rejects(shaky.route('/api/board/doctor'));
  fail = false;
  assert.deepEqual(await shaky.route('/api/board/doctor'), { ok: true }, 'a run that failed is not kept');
});
