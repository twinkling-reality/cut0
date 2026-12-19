// cut0 for an app that starts its MCP servers itself and talks to them on their standard input and
// output, as the Claude desktop app does with a local one: each line goes to cut0's own address, and
// its answer comes back as a line. For trying a chat with chat-try.mjs; it holds nothing of its own.
//
//   node test/chat-stdio.mjs <file with {"url", "token"}>
import fs from 'node:fs';
import readline from 'node:readline';

const { url, token } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (!/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(url)) { console.error('cut0 answers on this Mac alone: url is http://127.0.0.1:<port>/mcp.'); process.exit(2); }
let session = null;
let revision = null;

async function pass(line) {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  try {
    const r = await fetch(url, {
      method: 'POST', body: line,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...(session ? { 'mcp-session-id': session } : {}), ...(revision ? { 'mcp-protocol-version': revision } : {}) },
    });
    const text = await r.text();
    if (m.method === 'initialize') { session = r.headers.get('mcp-session-id'); revision = JSON.parse(text).result?.protocolVersion ?? null; }
    if (m.id === undefined || m.id === null) return;
    say(text ? JSON.parse(text) : { jsonrpc: '2.0', id: m.id, error: { code: -32603, message: `cut0 answered ${r.status} and nothing else.` } });
  } catch {
    if (m.id !== undefined && m.id !== null) say({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'cut0 is not running. Start it, then ask again.' } });
  }
}
// The first message says which revision the rest are in: they wait for its answer.
let first = null;
for await (const line of readline.createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  if (first) { await first; pass(line); } else first = pass(line);
}
