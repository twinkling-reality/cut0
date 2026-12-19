#!/usr/bin/env node
// A stand-in for `claude -p --output-format stream-json` in the runner's tests, so they cost
// nothing. It takes the same flags, reads the prompt on stdin, and replays a recorded stream:
// a JSONL file in the scripts folder named by "[script:<name>]" in the prompt. Each assistant
// event is written as recorded; each tool_use in it is then carried out for real against the MCP
// server in --mcp-config (only if --allowedTools names it, as the CLI's dontAsk mode does), and its
// tool_result written as a user event. It writes what it was given (flags, working folder,
// environment names, the values of those that route model calls, whether its Claude Code config
// folder is empty, prompt, the config file's mode) to <name>.witness.json beside the script, and
// adds the text of each tool result it got there as it goes.
// When the prompt says "Phase: plan" and <name>.plan.jsonl is there, that script is replayed and
// the witness is <name>.plan.witness.json.
//
// Usage: node stub-agent.mjs <scripts folder> <claude flags...>
// Or on its own, as one path (`cut0 serve --agent test/fixtures/stub-agent.mjs`): with no folder before
// the flags it answers every request with one made-up line, or plan, and writes no witness.
// Script lines besides stream-json events:
//   {"stub": "sleep", "ms": 200}          wait
//   {"stub": "hang", "ignoreTerm": true}  wait until killed (optionally ignoring SIGTERM)
//   {"stub": "exit", "code": 3}           exit now
//   {"stub": "stderr", "text": "..."}     write a line to stderr
//   {"stub": "raw", "text": "..."}        write a line to stdout as it is (not JSON)
//   {"stub": "bigline", "bytes": 9437184} stream bytes to stdout (optionally with "newline": true)
// An assistant event with "stub_hold": true is written, and then the stub waits until killed
// without carrying out its tool calls, so they stay in flight.
// In an init event, "tools": "$allowed" and "mcp_servers": "$mcp" are filled in from the flags;
// in a result event, "permission_denials": "$denials" lists the calls refused.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const given = process.argv.slice(2);
const alone = !given.length || given[0].startsWith('-');
const [dir, ...flags] = alone ? [null, ...given] : given;
const flag = (name) => { const i = flags.indexOf(name); return i >= 0 ? flags[i + 1] : undefined; };
const allowed = (flag('--allowedTools') ?? '').split(/[,\s]+/).filter(Boolean);
const configFile = flag('--mcp-config');

const prompt = await new Promise((resolve) => {
  const chunks = [];
  process.stdin.on('data', (c) => chunks.push(c));
  process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
});
const base = /\[script:([a-z0-9-]+)\]/.exec(prompt)?.[1] ?? 'missing';
const name = !alone && /^Phase: plan$/m.test(prompt) && fs.existsSync(path.join(dir, `${base}.plan.jsonl`)) ? `${base}.plan` : base;
const config = configFile ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : null;
const configDir = process.env.CLAUDE_CONFIG_DIR;
const witnessed = {
  flags, cwd: process.cwd(), env: Object.keys(process.env).sort(), prompt,
  route: Object.fromEntries(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS'].filter((k) => k in process.env).map((k) => [k, process.env[k]])),
  configDir: configDir ?? null, configEmpty: configDir ? fs.existsSync(configDir) && fs.readdirSync(configDir).length === 0 : null, results: [],
  configMode: configFile ? (fs.statSync(configFile).mode & 0o777).toString(8) : null, config,
};
const witness = () => alone || fs.writeFileSync(path.join(dir, `${name}.witness.json`), JSON.stringify(witnessed));
witness();

// Each line is handed to the pipe before the next step, as the CLI writes an event before it runs the tool.
process.stdout.on('error', () => process.exit(0));
const out = (ev) => new Promise((r) => { process.stdout.write(`${typeof ev === 'string' ? ev : JSON.stringify(ev)}\n`, r); });
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function post(server, body, extra = {}) {
  const u = new URL(server.url);
  const data = Buffer.from(JSON.stringify(body));
  const headers = { ...server.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'content-length': String(data.length), ...extra };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { let json = null; try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* none */ } resolve({ status: res.statusCode, json }); });
    });
    req.on('error', reject);
    req.end(data);
  });
}

let rpc = 1;
const ready = new Set();
async function call(serverName, tool, args) {
  const server = config?.mcpServers?.[serverName];
  if (!server) return { is_error: true, content: [{ type: 'text', text: `No MCP server ${serverName}` }] };
  if (!ready.has(serverName)) {
    await post(server, { jsonrpc: '2.0', id: rpc++, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'stub-agent', version: '1' } } });
    ready.add(serverName);
  }
  const r = await post(server, { jsonrpc: '2.0', id: rpc++, method: 'tools/call', params: { name: tool, arguments: args } }, { 'mcp-protocol-version': '2025-11-25' });
  if (r.status !== 200 || !r.json) return { is_error: true, content: [{ type: 'text', text: `MCP error: HTTP ${r.status}` }] };
  if (r.json.error) return { is_error: true, content: [{ type: 'text', text: `MCP error ${r.json.error.code}: ${r.json.error.message}` }] };
  return { is_error: r.json.result?.isError === true, content: (r.json.result?.content ?? []).filter((c) => c.type === 'text') };
}

const denials = [];
const SAID = /^Phase: plan$/m.test(prompt) ? 'A made-up plan from the stand-in agent: nothing was asked of Claude.' : 'A made-up answer from the stand-in agent: nothing was asked of Claude.';
const MADE = [
  { type: 'system', subtype: 'init', session_id: 'stub-session', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk', apiKeySource: 'none', served_by_anthropic: true },
  { type: 'assistant', message: { id: 'msg_stub', type: 'message', role: 'assistant', model: 'claude-stub-1', content: [{ type: 'text', text: SAID }], stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 } }, session_id: 'stub-session' },
  { type: 'result', subtype: 'success', is_error: false, result: SAID, num_turns: 1, duration_ms: 1, total_cost_usd: 0, session_id: 'stub-session', permission_denials: '$denials', usage: { input_tokens: 0, output_tokens: 0 } },
].map((ev) => JSON.stringify(ev));
const lines = alone ? MADE : fs.readFileSync(path.join(dir, `${name}.jsonl`), 'utf8').split('\n').filter((l) => l.trim());
for (const text of lines) {
  const ev = JSON.parse(text);
  if (ev.stub === 'sleep') { await sleep(ev.ms); continue; }
  if (ev.stub === 'hang') {
    if (ev.ignoreTerm) process.on('SIGTERM', () => {});
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  }
  if (ev.stub === 'exit') process.exit(ev.code);
  if (ev.stub === 'stderr') { await new Promise((r) => { process.stderr.write(`${ev.text}\n`, r); }); continue; }
  if (ev.stub === 'raw') { await out(ev.text); continue; }
  if (ev.stub === 'bigline') {
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    for (let left = ev.bytes; left > 0; left -= chunk.length) {
      const ok = process.stdout.write(left >= chunk.length ? chunk : chunk.subarray(0, left));
      if (!ok) await new Promise((r) => process.stdout.once('drain', r));
    }
    if (ev.newline) await out('');
    continue;
  }
  if (ev.type === 'system' && ev.subtype === 'init') {
    if (ev.tools === '$allowed') ev.tools = allowed;
    if (ev.mcp_servers === '$mcp') ev.mcp_servers = Object.keys(config?.mcpServers ?? {}).map((n) => ({ name: n, status: 'connected' }));
  }
  if (ev.type === 'result' && ev.permission_denials === '$denials') ev.permission_denials = denials;
  if (ev.stub_hold) {
    delete ev.stub_hold;
    await out(ev);
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  }
  if (ev.stub_defer) {
    delete ev.stub_defer;
    await out(ev);
    continue;
  }
  await out(ev);
  if (ev.type !== 'assistant') continue;
  const results = [];
  for (const b of ev.message?.content ?? []) {
    if (b.type !== 'tool_use') continue;
    const m = /^mcp__([A-Za-z0-9_-]+?)__(.+)$/.exec(b.name);
    if (!allowed.includes(b.name) || !m) {
      denials.push({ tool_name: b.name, tool_use_id: b.id, tool_input: b.input });
      results.push({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: `Claude requested permissions to use ${b.name}, but you haven't granted it yet.` });
      continue;
    }
    const r = await call(m[1], m[2], b.input);
    witnessed.results.push(r.content.map((c) => c.text).join('\n'));
    witness();
    results.push({ type: 'tool_result', tool_use_id: b.id, ...r });
  }
  if (results.length) await out({ type: 'user', message: { role: 'user', content: results }, parent_tool_use_id: ev.parent_tool_use_id ?? null, session_id: ev.session_id ?? 'stub-session' });
}
