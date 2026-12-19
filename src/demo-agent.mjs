#!/usr/bin/env node
// Synthetic stream-json agent for `cut0 demo`: speaks real MCP to cut0's door with zero network or
// model calls. Exits immediately on SIGTERM/SIGINT so daemon shutdown leaves no orphan processes.
import fs from 'node:fs';
import http from 'node:http';

const flags = process.argv.slice(2);
const flag = (name) => { const i = flags.indexOf(name); return i >= 0 ? flags[i + 1] : undefined; };
const allowed = (flag('--allowedTools') ?? '').split(/[,\s]+/).filter(Boolean);
const configFile = flag('--mcp-config');
const config = configFile ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : null;

const prompt = await new Promise((resolve) => {
  const chunks = [];
  process.stdin.on('data', (c) => chunks.push(c));
  process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
});

let exiting = false;
const timers = new Set();
function shutdown() {
  if (exiting) return;
  exiting = true;
  for (const t of timers) clearTimeout(t);
  timers.clear();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

const out = (ev) => new Promise((resolve) => {
  if (exiting) return resolve();
  process.stdout.write(`${JSON.stringify(ev)}\n`, resolve);
});
const sleep = (ms) => new Promise((resolve) => {
  if (exiting) return resolve();
  const t = setTimeout(() => { timers.delete(t); resolve(); }, ms);
  timers.add(t);
});

function post(server, body, extra = {}) {
  const u = new URL(server.url);
  const data = Buffer.from(JSON.stringify(body));
  const headers = { ...server.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'content-length': String(data.length), ...extra };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}

let rpc = 1;
let initialized = false;
async function callMcp(tool, args) {
  const server = config?.mcpServers?.cut0;
  if (!server) return { is_error: true, content: [{ type: 'text', text: 'No MCP server cut0' }] };
  if (!initialized) {
    await post(server, { jsonrpc: '2.0', id: rpc++, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'demo-agent', version: '1.0' } } });
    initialized = true;
  }
  const r = await post(server, { jsonrpc: '2.0', id: rpc++, method: 'tools/call', params: { name: tool, arguments: args } }, { 'mcp-protocol-version': '2025-11-25' });
  if (r.json?.error) return { is_error: true, content: [{ type: 'text', text: r.json.error.message }] };
  const res = r.json?.result;
  return { is_error: !!res?.isError, content: res?.content ?? [{ type: 'text', text: JSON.stringify(res ?? null) }] };
}

const sessionId = 'demo-session';
const say = (text, uses = [], extra = {}) => out({
  type: 'assistant',
  message: { role: 'assistant', content: [...(text ? [{ type: 'text', text }] : []), ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] },
  session_id: sessionId,
  ...extra,
});
const toolRes = (id, res, extra = {}) => out({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: !!res.is_error, content: res.content }] },
  session_id: sessionId,
  ...extra,
});
const done = (text) => out({
  type: 'result', subtype: 'success', is_error: false, result: text,
  num_turns: 3, total_cost_usd: 0, permission_denials: [],
});

async function runTool(id, toolName, args, { text = '', parent = null } = {}) {
  const full = `mcp__cut0__${toolName}`;
  const extra = parent ? { parent_tool_use_id: parent } : {};
  await say(text, [[id, full, args]], extra);
  const res = await callMcp(toolName, args);
  await toolRes(id, res, extra);
  return res;
}

const phase = /^Phase:\s*(\w+)/m.exec(prompt)?.[1] ?? 'ask';
// What this run does, by the words it was asked with (demo.mjs).
const runsFile = flag('--runs');
const runs = runsFile ? JSON.parse(fs.readFileSync(runsFile, 'utf8')) : {};
const job = runs[Object.keys(runs).find((words) => prompt.includes(words))] ?? {};
const mode = job.does ?? 'complete';
const project = job.project ?? 'demo-film';
const clipA = job.a ?? '';
const clipB = job.b ?? '';
const scene = job.scene ?? '';

await out({
  type: 'system', subtype: 'init', session_id: sessionId,
  tools: allowed, mcp_servers: [{ name: 'cut0', status: 'connected' }],
  model: 'demo-agent', permissionMode: 'dontAsk',
});

if (mode === 'complete') {
  if (phase === 'plan') {
    await runTool('p_brief', 'brief', { project, ...(scene ? { scene } : {}) }, { text: 'Checking scene brief and standing notes.' });
    await done('Compare a J-cut audio lead against an L-cut carry across the turn.\nKeep both rough cuts tight and rhythmic.\nVersions: 2');
  } else {
    await runTool('m_brief', 'brief', { project, ...(scene ? { scene } : {}) }, { text: 'Reviewing the scene before starting sub-agent timing pass.' });
    await say('Delegating rhythm check to pacing scout.', [['sub_pace', 'Agent', { description: 'Compare split edit timing', subagent_type: 'pacing-scout' }]]);
    await sleep(30);
    await runTool('sub_find', 'find', { project, type: 'concept', text: 'j-cut' }, { text: 'Looking up split-edit craft concepts.', parent: 'sub_pace' });
    await runTool('sub_step', 'propose', {
      project,
      steps: [{ do: 'Lead incoming dialogue half a second before the turn cut', why: 'Carries momentum into the visual shift', check: 'Voice enters cleanly at 0.5 s before picture cut', technique: 'j-cut', film_range: { in: '1/2', out: '3' } }],
      links: clipA ? [{ from: `cut0://range/${clipA}/0-2`, to: 'match-cut', relation: 'example', note: 'Motion continuity into the turn' }] : [],
    }, { text: 'Recording split-edit step and craft link.', parent: 'sub_pace' });
    await toolRes('sub_pace', { is_error: false, content: [{ type: 'text', text: 'Pacing scout completed timing notes.' }] });
    await runTool('m_exp_a', 'export_fcpxml', {
      project, name: 'J-cut lead',
      ranges: [{ asset: clipA, in: 0, out: 1.5 }, { asset: clipB, in: 1, out: 3, audioStart: 0.5, audioDuration: 2.5 }],
    }, { text: 'Exporting J-cut lead option.' });
    await runTool('m_exp_b', 'export_fcpxml', {
      project, name: 'L-cut carry',
      ranges: [{ asset: clipA, in: 0, out: 2, audioStart: 0, audioDuration: 2.5 }, { asset: clipB, in: 1.5, out: 3 }],
    }, { text: 'Exporting L-cut carry option.' });
    await done([
      'Two split-edit options ready for the turn.',
      'A: J-cut lead',
      'B: L-cut carry',
      'Direction A: Pull incoming voice ahead of cut',
      'Direction B: Hold outgoing room tone past cut',
      'Why A: Bridges energy into the turn half a second early.',
      'Why B: Softens the visual shift so the beat breathes.',
    ].join('\n'));
  }
} else if (phase === 'plan') {
  await runTool('lp_brief', 'brief', { project, ...(scene ? { scene } : {}) }, { text: 'Reading the middle scene brief.' });
  await done('Audition tighter L-cut pacing across the middle section.\nKeep camera motion continuous across transitions.\nVersions: 1');
} else {
  await runTool('lm_brief', 'brief', { project, ...(scene ? { scene } : {}) }, { text: 'Reading the middle scene before testing rhythm passes.' });
  await runTool('lm_step', 'propose', {
    project,
    steps: [{ do: 'Hold outgoing ambience across the middle bridge', why: 'Smooths the transition between harbor shots', check: 'Room tone carries half a second over the cut', technique: 'l-cut', film_range: { in: '1', out: '4' } }],
  }, { text: 'Logging initial L-cut rhythm note.' });
  // Start an active sub-agent and keep an in-flight tool call live, cycling periodically until stopped.
  await say('Starting rhythm scout to audition alternate cut points.', [['sub_live', 'Agent', { description: 'Auditioning alternate cut points', subagent_type: 'rhythm-scout' }]]);
  let n = 1;
  while (!exiting) {
    const uid = `live_step_${n}`;
    const args = n % 2 === 1 ? { project, type: 'concept', text: 'l-cut' } : { project, ...(scene ? { scene } : {}) };
    const tool = n % 2 === 1 ? 'find' : 'brief';
    await say(`Audition pass ${n}: checking cut rhythm.`, [[uid, `mcp__cut0__${tool}`, args]], { parent_tool_use_id: 'sub_live' });
    await sleep(2500);
    if (exiting) break;
    const res = await callMcp(tool, args).catch(() => ({ is_error: true, content: [{ type: 'text', text: 'stopped' }] }));
    if (exiting) break;
    await toolRes(uid, res, { parent_tool_use_id: 'sub_live' });
    n += 1;
  }
}
