#!/usr/bin/env node
// cut0 on the command line: start the daemon, or call it as a lane. The lane's token comes from
// CUT0_LANE_TOKEN (or --token); the lead's token is in the data folder's lead.token.
// Exit codes: 0 done, 2 refused (the reply says what to fix), 1 could not reach the daemon or failed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const USAGE = `usage: cut0 <command> [options]

  serve      [--port 4756] [--data <dir>] [--keys <dir>] [--footage <dir>]... [--board <dir>]
             [--load-limit 20] [--accept-log]
  board-link [--data <dir>] [--keys <dir>]       (prints the one-time link that opens the board)
  token      mint --lane <name> [--scopes read,propose,post,export] | revoke --lane <name>
  ingest     --project <id> --folder <dir> [--title <text>] [--reference]
  status     [--project <id>]
  find       <words> [--project <id>] [--type asset|claim|observation|post|owner_words]
  read       <cut0:// address>
  propose    --project <id> --file <claims.json>       (a JSON list of claims)
  post       --file <post.json>
  inbox      [--after <n>]
  checkpoint [--done <text>] [--next <text>] [--cursor <n>]
  resume
  export     --project <id> --name <name> --ranges <id or address>,... [--rate 25]
  relay      --post <id> --text <the owner's words> [--option <id>] [--chat-time <iso time>]

  Every command but serve and board-link talks to the daemon at --api (default
  http://127.0.0.1:4756) with the token in CUT0_LANE_TOKEN or --token. token uses the lead's
  token from --data <dir>/lead.token when no --token is given; ingest needs the lead's token.
  The key folder (--keys) holds the log key, the log head and the owner session; by default it
  is in ~/Library/Application Support/cut0. --accept-log starts even when the log does not match
  its chain or head, and says so in the log.`;

function parse(argv) {
  const out = { _: [], footage: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    const v = next !== undefined && !next.startsWith('--') ? argv[++i] : true;
    if (key === 'footage') out.footage.push(v);
    else out[key] = v;
  }
  return out;
}

const defaultData = () => path.resolve(HERE, '..', '..', 'cut0-data');

async function call(a, method, route, body) {
  const api = a.api ?? process.env.CUT0_API ?? 'http://127.0.0.1:4756';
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
    return 1;
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(out.line ?? JSON.stringify(out));
    return res.status >= 500 ? 1 : 2;
  }
  console.log(a.json ? JSON.stringify(out) : out.line ?? JSON.stringify(out, null, 2));
  if (a.json === undefined && out.token) console.log(out.token);
  return 0;
}

const readFileJson = (f) => JSON.parse(fs.readFileSync(path.resolve(f), 'utf8'));

async function main(argv) {
  const a = parse(argv);
  const [cmd, ...rest] = a._;
  const tool = (name, args) => call(a, 'POST', `/api/tools/${name}`, args);
  switch (cmd) {
    case 'serve': {
      const { startDaemon } = await import('../src/daemon.mjs');
      const d = await startDaemon({
        port: a.port ? Number(a.port) : undefined, dataDir: a.data ?? defaultData(), footage: a.footage,
        keyDir: typeof a.keys === 'string' ? a.keys : undefined, acceptLog: a['accept-log'] === true,
        boardDir: typeof a.board === 'string' ? a.board : undefined, loadLimit: a['load-limit'] ? Number(a['load-limit']) : undefined,
      });
      const quit = async () => { await d.stop(); process.exit(0); };
      process.on('SIGINT', quit);
      process.on('SIGTERM', quit);
      return null;
    }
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
    case 'token':
      a.lead = true;
      if (rest[0] === 'mint') return call(a, 'POST', '/api/tokens', { lane: a.lane, ...(a.scopes ? { scopes: String(a.scopes).split(',') } : {}) });
      if (rest[0] === 'revoke') return call(a, 'POST', '/api/tokens/revoke', { lane: a.lane });
      break;
    case 'ingest': return tool('ingest', { project: a.project, folder: a.folder && path.resolve(a.folder), title: a.title, reference: !!a.reference });
    case 'status': return call(a, 'GET', `/api/read?uri=${encodeURIComponent(a.project ? `cut0://project/${a.project}` : 'cut0://projects')}`);
    case 'find': return tool('find', { text: rest.join(' ') || undefined, project: a.project, type: a.type });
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
