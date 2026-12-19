#!/usr/bin/env node
// cut0 on the command line: start the daemon, or call it as a lane. The lane's token comes from
// CUT0_LANE_TOKEN (or --token); the lead's token is in the data folder's lead.token.
// Exit codes: 0 done, 2 refused (the reply says what to fix), 1 could not reach the daemon or failed.
// doctor: 0 when nothing stops cut0 from starting, 1 when something does.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const USAGE = `usage: cut0 <command> [options]

  serve      [--port 4756] [--data <dir>] [--keys <dir>] [--footage <dir>]... [--notes <dir>]...
             [--board <dir>] [--cache <dir>] [--load-limit <cores>] [--accept-log] [--verify-full] [--backups <dir>] [--qos tier|background|utility|off] [--remux-hevc]
             [--claude-projects <dir>]      (where Claude Code keeps session transcripts; ~/.claude/projects by default)
             [--claude-skip <dir>]          (a working folder whose Claude Code sessions are never read; the data folder never is)
             [--agent <program>] [--agent-model <name>] [--max-runs <n>]   (the claude CLI that runs Ask and Agent requests)
             [--separate <dir>] [--separate-device mps|cpu]  (the local model that splits sound for listen)
  demo       [--port 4810] [--data <dir>] [--keys <dir>] [--board <dir>] [--cache <dir>] [--no-serve]
                                            (creates a synthetic film with parts, versions, threads, a finished run and a live run, then serves it)
  doctor     [--data <dir>] [--keys <dir>] [--port 4756] [--cache <dir>] [--separate <dir>] [--agent <program>]
             [--claude-projects <dir>] [--separate-device mps|cpu] [--agents <dir>] [--json]
                                            (what this Mac has and lacks for cut0, each with the step that fixes it;
                                             needs no daemon, changes nothing and fetches nothing;
                                             exit 0 when nothing stops cut0 from starting, 1 when something does)
  service    install [--data <dir>] [--port 4756] [the folder and program options of serve]
             | uninstall | status [--json]
                                            (a launch agent that starts cut0 at login and again if it stops,
                                             with its output in the data folder's daemon.log)
             [--agents <dir>] [--loader <program>]
                                            (another folder for the agent file and another program to load it
                                             than ~/Library/LaunchAgents and launchctl)
  listen-check --url <page> [--start <s>] [--seconds 10] [--browser default|<bundle id>] | --app <bundle id> | --pid <pid>
             [--separate <dir>] [--separate-device mps|cpu]
                                            (listens once on this Mac and prints the numbers; nothing is kept)
  backup                                    (a backup of the database now, with the lead token)
  import-board --project <id> [--from http://127.0.0.1:4747]
                                            (decisions, answers and media of an earlier board, read with GET only)
  import-fcp --project <id> [--library <name>] [--backups-root <dir>] | --bundle <x.fcpbundle> | --copy <dir>
                                            (a Final Cut library, from its newest finished backup by default)
             --watch [--off]                (read again after each new finished backup, at background QoS)
  board-link [--data <dir>] [--keys <dir>]       (prints the one-time link that opens the board)
  passkeys   verify [--data <dir>] [--pin "<fingerprint>"]...
                                            (checks every owner event against the passkeys in the log, and
                                             with pins, each passkey against the fingerprint kept at enrolment)
  token      mint --lane <name> [--scopes read,propose,post,export] [--model <name>] [--role <job>] [--title <work>] [--goal <team goal>]
             [--project <id> [--scene <scene> | --thread <thread>]] | revoke --lane <name>
  connect    --lane <name> [the options of token mint] [--json]
                                            (mints the lane's token and prints the one claude mcp add line that
                                             connects an agent chat; --json prints the .mcp.json entry instead)
  disconnect --lane <name>                  (revokes the lane's token and prints the claude mcp remove line)
  ingest     --project <id> --folder <dir> [--title <text>] [--reference] [--skip a,b] [--derived]
             --project <id> --retry-failed [all]   (queue failed jobs again: those whose cause is now handled, or all)
  status     [--project <id>]
  find       <words> [--project <id>] [--type asset|claim|observation|post|owner_words|decision|precedent|...]
             [--phrasing <text>]... [--scene <scene>] [--topics song,pace]
  brief      --project <id> [--scene <scene>] [--topics song,pace]
  read       <cut0:// address>
  md         --project <id> --out <dir>      (writes brief, precedents, decisions and glossary as read-only .md)
  propose    --project <id> --file <claims.json>       (a JSON list of claims)
  post       --file <post.json>
  inbox      [--after <n>]
  checkpoint [--done <text>] [--next <text>] [--cursor <n>]
  resume
  export     --project <id> --name <name> --ranges <id or address>,... [--rate 25]
  relay      --post <id> --text <the owner's words> [--option <id>] [--chat-time <iso time>]

  Every command but serve, demo, doctor, service, board-link, passkeys and listen-check talks to the daemon at --api (default
  http://127.0.0.1:4756) with the token in CUT0_LANE_TOKEN or --token. token uses the lead's
  token from --data <dir>/lead.token when no --token is given; ingest needs the lead's token.
  The key folder (--keys) holds the log key, the log head, the startup checkpoint and the owner session; by default it
  is in ~/Library/Application Support/cut0. --verify-full bypasses the startup checkpoint and checks the whole chain and views.
  --accept-log starts even when the log does not match its chain or head, and says so in the log.`;

function parse(argv) {
  const out = { _: [], footage: [], notes: [], phrasing: [], pin: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    const v = next !== undefined && !next.startsWith('--') ? argv[++i] : true;
    if (key === 'footage' || key === 'notes' || key === 'phrasing' || key === 'pin') out[key].push(v);
    else out[key] = v;
  }
  return out;
}

const defaultData = () => path.resolve(HERE, '..', '..', 'cut0-data');

const apiOf = (a) => a.api ?? process.env.CUT0_API ?? 'http://127.0.0.1:4756';

// One request to the daemon. Returns { code } on failure (said on stderr), or { code: 0, out }.
async function send(a, method, route, body) {
  const api = apiOf(a);
  let token = a.token ?? process.env.CUT0_LANE_TOKEN;
  if (!token && a.lead) {
    const f = path.join(path.resolve(a.data ?? defaultData()), 'lead.token');
    if (fs.existsSync(f)) token = fs.readFileSync(f, 'utf8').trim();
  }
  let res;
  try {
    res = await fetch(api + route, {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    console.error(`cannot reach the cut0 daemon at ${api}: ${e.cause?.code ?? e.message}. Start it with: cut0 serve`);
    return { code: 1 };
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(out.line ?? JSON.stringify(out));
    return { code: res.status >= 500 ? 1 : 2 };
  }
  return { code: 0, out };
}

async function call(a, method, route, body) {
  const { code, out } = await send(a, method, route, body);
  if (code) return code;
  console.log(a.json ? JSON.stringify(out) : out.line ?? JSON.stringify(out, null, 2));
  if (a.json === undefined && out.token) console.log(out.token);
  return 0;
}

// The body of a mint: the lane, and the options token mint and connect share.
const mintBody = (a) => ({
  lane: a.lane, ...(a.scopes ? { scopes: String(a.scopes).split(',') } : {}), ...(typeof a.model === 'string' ? { model: a.model } : {}),
  ...Object.fromEntries(['role', 'title', 'goal', 'project', 'scene', 'thread'].filter((k) => typeof a[k] === 'string').map((k) => [k, a[k]])),
});

// Connect an agent chat in one step: mint the lane's token, then print the one line that adds cut0
// to Claude Code's own settings for the folder the line is run in (local scope: nothing is written
// into that folder). With --json, the .mcp.json entry for other MCP clients. The token goes to this
async function connect(a) {
  a.lead = true;
  const { claudeAdd } = await import('../src/connect.mjs');
  const { code, out } = await send(a, 'POST', '/api/tokens', mintBody(a));
  if (code) return code;
  const url = `${apiOf(a).replace(/\/+$/, '')}/mcp`;
  if (a.json) {
    console.log(JSON.stringify({ mcpServers: { cut0: { type: 'http', url, headers: { Authorization: `Bearer ${out.token}` } } } }, null, 2));
    return 0;
  }
  console.log(claudeAdd(apiOf(a), out.token));
  console.log('Paste it into a terminal in the agent chat\'s folder: it adds cut0 to Claude Code\'s own settings for that folder and writes nothing into it.');
  console.log('Then restart the chat, or open /mcp in it, to see cut0.');
  return 0;
}

async function disconnect(a) {
  a.lead = true;
  const { CLAUDE_REMOVE } = await import('../src/connect.mjs');
  const { code } = await send(a, 'POST', '/api/tokens/revoke', { lane: a.lane });
  if (code) return code;
  console.log(CLAUDE_REMOVE);
  console.log(`Revoked ${a.lane}'s token. Paste the line into a terminal in the agent chat's folder to take cut0 out of its settings.`);
  return 0;
}

const readFileJson = (f) => JSON.parse(fs.readFileSync(path.resolve(f), 'utf8'));
// The scene a find or a brief is for. A --part left from before scenes is sent as it is, so the
// daemon refuses it with the fix.
const scenePart = (a) => ({ ...(typeof a.scene === 'string' ? { scene: a.scene } : {}), ...(a.part !== undefined ? { part: a.part } : {}) });

// The project's Markdown views as files an agent can read with its own tools. Each file is read-only
// (mode 444) and is replaced whole on every run: edits to it change nothing in cut0.
async function markdownFiles(a) {
  if (typeof a.project !== 'string' || typeof a.out !== 'string') { console.error('md needs --project <id> and --out <dir>'); return 2; }
  const api = a.api ?? process.env.CUT0_API ?? 'http://127.0.0.1:4756';
  const token = a.token ?? process.env.CUT0_LANE_TOKEN;
  const dir = path.resolve(a.out);
  fs.mkdirSync(dir, { recursive: true });
  for (const view of ['brief', 'precedents', 'decisions', 'glossary', 'bible']) {
    let res;
    try {
      res = await fetch(`${api}/api/read?uri=${encodeURIComponent(`cut0://md/${a.project}/${view}`)}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    } catch (e) {
      console.error(`cannot reach the cut0 daemon at ${api}: ${e.cause?.code ?? e.message}. Start it with: cut0 serve`);
      return 1;
    }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { console.error(out.line ?? JSON.stringify(out)); return res.status >= 500 ? 1 : 2; }
    const file = path.join(dir, `${view}.md`);
    if (fs.existsSync(file)) fs.chmodSync(file, 0o644);
    const tmp = `${file}.part-${process.pid}`;
    fs.writeFileSync(tmp, out.markdown, { mode: 0o644 });
    fs.renameSync(tmp, file);
    fs.chmodSync(file, 0o444);
  }
  console.log(`Wrote brief.md, precedents.md, decisions.md and glossary.md for ${a.project}, read-only.`);
  return 0;
}

// Verify later, from the database alone (read only): the daemon need not run. Fingerprints are
// never printed, only whether each passkey matches one the owner kept.
async function passkeys(a, rest) {
  if (rest[0] !== 'verify') { console.error('usage: cut0 passkeys verify [--data <dir>] [--pin "<fingerprint>"]...'); return 2; }
  const file = path.join(path.resolve(a.data ?? defaultData()), 'cut0.db');
  if (!fs.existsSync(file)) { console.error(`no database at ${file}: give --data <dir>`); return 2; }
  const { DatabaseSync } = await import('node:sqlite');
  const { auditPasskeys } = await import('../src/passkey-audit.mjs');
  const db = new DatabaseSync(file, { readOnly: true });
  let r;
  try { r = auditPasskeys(db, { pins: a.pin.length ? a.pin.map(String) : null }); } finally { db.close(); }
  if (a.json) { console.log(JSON.stringify(r)); return r.ok ? 0 : 2; }
  const now = r.credentials.filter((c) => c.active).length;
  console.log(`Passkeys in the log: ${r.credentials.length}, ${now} enrolled now.`);
  for (const c of r.credentials) {
    const pin = c.pinned === null ? 'no pin given' : c.pinned ? 'matches a pin' : 'NOT PINNED: its fingerprint matches none you gave';
    console.log(`  ${c.id}  ${c.how} ${c.added}, ${c.active ? 'enrolled' : 'removed'}, ${pin}`);
  }
  console.log(`Owner events: ${r.owner_events}; ${r.signed} signed with a passkey and verified; ${r.before_enrolment} before the first passkey.`);
  if (r.problems.length) for (const p of r.problems) console.log(`  event ${p.event} (${p.kind}): ${p.why}`);
  else console.log('No problems found.');
  return r.ok ? 0 : 2;
}

// One listen on this Mac, without the daemon: the numbers, or what stood in the way.
async function listenCheck(a) {
  const { listen, createListenTool, separateCommand } = await import('../src/listen.mjs');
  const seconds = Number(a.seconds ?? 10);
  const source = typeof a.url === 'string' ? { url: a.url, start_s: Number(a.start ?? 0), ...(typeof a.browser === 'string' ? { browser: a.browser } : {}) } : typeof a.app === 'string' ? { bundle: a.app } : a.pid ? { pid: Number(a.pid) } : null;
  if (!source || !Number.isFinite(seconds)) { console.error(USAGE); return 2; }
  const bin = await createListenTool({ log: (l) => console.error(l) })();
  const separate = typeof a.separate === 'string' ? separateCommand(a.separate, typeof a['separate-device'] === 'string' ? a['separate-device'] : 'mps') : null;
  const r = await listen({ capture: [bin], separate, source, seconds, log: (l) => console.error(l), onEvent: (e) => { if (e.line) console.error(e.line); } }).done;
  console.log(r.line);
  if (r.status !== 'done') return r.status === 'failed' ? 1 : 2;
  const { loudness, ...rest } = r.measures;
  console.log(JSON.stringify({ title: r.title, from_s: r.from_s, separated: r.separated, ...rest, loudness: { t0: loudness.t0, step: loudness.step, points: loudness.mix.length } }, null, 2));
  return 0;
}

function badOptions(a, names) {
  const bare = names.find((k) => a[k] === true);
  if (bare) return `--${bare} needs a value.`;
  if (a.port !== undefined && !/^\d+$/.test(a.port)) return `--port ${a.port} is not a port: give a number from 1 to 65535.`;
  return null;
}

// What this Mac has and lacks for cut0, with no daemon. Nothing is changed and nothing is fetched.
// The command ends once the list is out, so a lookup the system never answers (a folder on a
// volume that went away) cannot keep it open, and a stop takes the programs it asked with it.
async function doctor(a) {
  const bad = badOptions(a, ['data', 'keys', 'port', 'cache', 'separate', 'separate-device', 'agent', 'claude-projects', 'agents']);
  if (bad) { console.error(bad); return 2; }
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(s, () => process.exit(1));
  const { runDoctor, doctorText } = await import('../src/doctor.mjs');
  const str = (k) => (typeof a[k] === 'string' ? a[k] : undefined);
  const r = await runDoctor({
    dataDir: a.data ?? defaultData(), keyDir: str('keys'), port: a.port !== undefined ? Number(a.port) : undefined, cacheDir: str('cache'),
    claudeProjects: str('claude-projects'), agent: str('agent'), separate: str('separate'), separateDevice: str('separate-device'), agentsDir: str('agents'),
  });
  await new Promise((done) => process.stdout.write(a.json ? `${JSON.stringify(r, null, 2)}\n` : doctorText(r), done));
  process.exit(r.ok ? 0 : 1);
}

// <program> name another folder for the agent file and another program to load it than
// ~/Library/LaunchAgents and launchctl.
async function service(a, rest) {
  const what = rest[0];
  if (!['install', 'uninstall', 'status'].includes(what)) {
    console.error('usage: cut0 service install [--data <dir>] [--port 4756] [the folder and program options of serve] | uninstall | status [--json]');
    return 2;
  }
  const bad = badOptions(a, ['data', 'keys', 'port', 'board', 'cache', 'backups', 'claude-projects', 'claude-skip', 'separate', 'separate-device', 'load-limit', 'qos', 'agent', 'agent-model', 'max-runs', 'agents', 'loader'])
    ?? ([...a.footage, ...a.notes].includes(true) ? '--footage and --notes each need a folder.' : null);
  if (bad) { console.error(bad); return 2; }
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') { console.error('cut0 service starts cut0 with launchd, which is part of macOS.'); return 2; }
  const s = await import('../src/service.mjs');
  const { runProgram, probePort } = await import('../src/doctor-probes.mjs');
  const { DEFAULT_PORT } = await import('../src/daemon.mjs');
  const agentsDir = typeof a.agents === 'string' ? path.resolve(a.agents) : s.defaultAgentsDir();
  const loader = typeof a.loader === 'string' ? a.loader : s.LOADER;
  // Asking launchd is quick; letting go of an agent can take as long as cut0 takes to stop.
  const base = { agentsDir, load: (args) => runProgram(loader, args, { timeoutMs: args[0] === 'print' ? 5000 : 30000 }), uid: process.getuid(), probe: (p) => probePort(p) };
  const port = a.port !== undefined ? Number(a.port) : DEFAULT_PORT;
  let r;
  if (what === 'install') {
    const serve = s.serveArgsOf(a);
    if (serve.refused) { console.error(serve.refused); return 2; }
    const dataDir = path.resolve(a.data ?? defaultData());
    const { runDoctor } = await import('../src/doctor.mjs');
    r = await s.install({
      ...base, dataDir, port, serveArgs: serve.args, env: process.env,
      checks: () => runDoctor({ dataDir, keyDir: typeof a.keys === 'string' ? a.keys : undefined, port, only: 'start' }),
    });
  } else if (what === 'uninstall') {
    r = await s.uninstall(base);
  } else {
    r = await s.status({ ...base, port });
    if (a.json) { const { code, lines, ...facts } = r; console.log(JSON.stringify(facts, null, 2)); return code; }
  }
  for (const l of r.lines) (r.code ? console.error : console.log)(l);
  return r.code;
}

async function main(argv) {
  const a = parse(argv);
  const [cmd, ...rest] = a._;
  const tool = (name, args) => call(a, 'POST', `/api/tools/${name}`, args);
  switch (cmd) {
    case 'serve': {
      if (a.cache === true) { console.error('--cache needs a folder path.'); return 2; }
      const { startDaemon } = await import('../src/daemon.mjs');
      const d = await startDaemon({
        port: a.port ? Number(a.port) : undefined, dataDir: a.data ?? defaultData(), footage: a.footage, notes: a.notes,
        keyDir: typeof a.keys === 'string' ? a.keys : undefined, acceptLog: a['accept-log'] === true,
        verifyFull: a['verify-full'] === true,
        backupDir: typeof a.backups === 'string' ? a.backups : undefined, remuxHevc: a['remux-hevc'] === true,
        cacheDir: typeof a.cache === 'string' ? a.cache : undefined,
        qos: a.qos === 'off' ? null : typeof a.qos === 'string' ? a.qos : undefined,
        boardDir: typeof a.board === 'string' ? a.board : undefined, loadLimit: a['load-limit'] ? Number(a['load-limit']) : undefined,
        claudeProjects: typeof a['claude-projects'] === 'string' ? a['claude-projects'] : undefined,
        claudeSkip: typeof a['claude-skip'] === 'string' ? a['claude-skip'] : undefined,
        agent: {
          ...(typeof a.agent === 'string' ? { command: [a.agent] } : {}),
          ...(typeof a['agent-model'] === 'string' ? { model: a['agent-model'] } : {}),
          ...(a['max-runs'] !== undefined ? { maxRuns: Number(a['max-runs']) } : {}),
        },
        ...(typeof a.separate === 'string' ? { listen: { separate: (await import('../src/listen.mjs')).separateCommand(a.separate, typeof a['separate-device'] === 'string' ? a['separate-device'] : 'mps') } } : {}),
      });
      const quit = async () => { await d.stop(); process.exit(0); };
      // Ctrl-C, a stop, or the terminal closing: listens end first, page before tap.
      process.on('SIGINT', quit);
      process.on('SIGTERM', quit);
      process.on('SIGHUP', quit);
      return null;
    }
    case 'demo': {
      if (a.cache === true) { console.error('Refused: --cache needs a folder path.'); return 2; }
      const { createDemo, DEMO_DEFAULT_PORT } = await import('../src/demo.mjs');
      let demo;
      try {
        demo = await createDemo({
          port: a.port !== undefined ? Number(a.port) : DEMO_DEFAULT_PORT,
          dataDir: typeof a.data === 'string' ? a.data : undefined,
          keyDir: typeof a.keys === 'string' ? a.keys : undefined,
          boardDir: typeof a.board === 'string' ? a.board : undefined,
          cacheDir: typeof a.cache === 'string' ? a.cache : undefined,
          quiet: true,
        });
      } catch (e) {
        if (e?.name === 'Refusal') {
          console.error(`Refused: ${e.problems.map((p) => p.fix).join(' ')}`);
          return 2;
        }
        throw e;
      }
      if (a['no-serve'] === true) {
        console.log(`Demo ready in ${demo.dataDir} (project ${demo.project}, completed ${demo.runs.completed}, live ${demo.runs.live}).`);
        await demo.stop();
        return 0;
      }
      console.log(`cut0 demo serving ${demo.project} at ${demo.url}`);
      console.log(`Board link: ${demo.boardLink}`);
      console.log(`Data folder: ${demo.dataDir}`);
      console.log(`Runs: completed ${demo.runs.completed}, live ${demo.runs.live}`);
      let stopping = false;
      const quit = async () => {
        if (stopping) return;
        stopping = true;
        await demo.stop();
        process.exit(0);
      };
      process.on('SIGINT', quit);
      process.on('SIGTERM', quit);
      process.on('SIGHUP', quit);
      return null;
    }
    case 'import-board':
      a.lead = true;
      return call(a, 'POST', '/api/import/board', { project: a.project, from: a.from ?? 'http://127.0.0.1:4747' });
    case 'import-fcp': {
      a.lead = true;
      const abs = (p) => (typeof p === 'string' ? path.resolve(p) : undefined);
      const source = a.bundle ? { bundle: abs(a.bundle) } : a.copy ? { copy: abs(a.copy) }
        : { backups: { ...(a['backups-root'] ? { root: abs(a['backups-root']) } : {}), ...(a.library ? { library: a.library } : {}) } };
      if (a.watch) {
        if (!source.backups) throw new Error('--watch reads the automatic backups: use --library and --backups-root, not --bundle or --copy');
        return call(a, 'POST', '/api/import/fcp/watch', { project: a.project, ...source, on: !a.off });
      }
      return call(a, 'POST', '/api/import/fcp', { project: a.project, ...source });
    }
    case 'backup':
      a.lead = true;
      return call(a, 'POST', '/api/backup', {});
    case 'board-link': {
      const { defaultKeyDir } = await import('../src/daemon.mjs');
      let keys = typeof a.keys === 'string' ? path.resolve(a.keys) : null;
      if (!keys) {
        const data = path.resolve(a.data ?? defaultData());
        if (!fs.existsSync(data)) { console.error(`no data folder at ${data}: give --data, or start cut0 serve first`); return 2; }
        keys = defaultKeyDir(fs.realpathSync(data));
      }
      const f = path.join(keys, 'board-link');
      if (!fs.existsSync(f)) { console.error('no board link yet: start cut0 serve, which writes one'); return 2; }
      console.log(fs.readFileSync(f, 'utf8').trim());
      return 0;
    }
    case 'listen-check': return listenCheck(a);
    case 'doctor': return doctor(a);
    case 'service': return service(a, rest);
    case 'passkeys': return passkeys(a, rest);
    case 'token':
      a.lead = true;
      if (rest[0] === 'mint') return call(a, 'POST', '/api/tokens', mintBody(a));
      if (rest[0] === 'revoke') return call(a, 'POST', '/api/tokens/revoke', { lane: a.lane });
      break;
    case 'connect': return connect(a);
    case 'disconnect': return disconnect(a);
    case 'ingest':
      if (a['retry-failed'] !== undefined) return tool('ingest', { project: a.project, retry_failed: a['retry-failed'] === 'all' ? 'all' : true });
      return tool('ingest', {
      project: a.project, folder: a.folder && path.resolve(a.folder), title: a.title, reference: !!a.reference,
      ...(typeof a.skip === 'string' ? { skip: a.skip.split(',').filter(Boolean) } : {}), ...(a.derived === true ? { derived: true } : {}),
    });
    case 'status': return call(a, 'GET', `/api/read?uri=${encodeURIComponent(a.project ? `cut0://project/${a.project}` : 'cut0://projects')}`);
    case 'find': return tool('find', {
      text: rest.join(' ') || undefined, project: a.project, type: a.type, ...(a.phrasing.length ? { phrasings: a.phrasing } : {}),
      ...scenePart(a), ...(typeof a.topics === 'string' ? { topics: a.topics.split(',').filter(Boolean) } : {}),
    });
    case 'brief': return tool('brief', { project: a.project, ...scenePart(a), ...(typeof a.topics === 'string' ? { topics: a.topics.split(',').filter(Boolean) } : {}) });
    case 'md': return markdownFiles(a);
    case 'read': return call(a, 'GET', `/api/read?uri=${encodeURIComponent(rest[0] ?? '')}`);
    case 'propose': return tool('propose', { project: a.project, claims: readFileJson(a.file) });
    case 'post': return tool('board_post', readFileJson(a.file));
    case 'inbox': return tool('board_inbox', a.after !== undefined ? { after: Number(a.after) } : {});
    case 'checkpoint': return tool('lane_checkpoint', { done: a.done, next: a.next, ...(a.cursor !== undefined ? { cursor: Number(a.cursor) } : {}) });
    case 'resume': return tool('lane_resume', {});
    case 'export': return tool('export_fcpxml', { project: a.project, name: a.name, ranges: String(a.ranges ?? '').split(',').filter(Boolean), ...(a.rate ? { rate: String(a.rate) } : {}) });
    case 'relay': return tool('relay', { post: a.post, text: a.text, ...(a.option ? { option: a.option } : {}), chat_time: a['chat-time'] ?? new Date().toISOString() });
    default: break;
  }
  console.error(USAGE);
  return cmd === undefined || cmd === 'help' ? 0 : 2;
}

const code = await main(process.argv.slice(2));
if (code !== null) process.exitCode = code;
