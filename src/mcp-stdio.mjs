// `cut0 mcp`: cut0's tools for one chat, through a small program that runs as long as the chat does (MCP
// over stdio: one JSON message a line).
//
// Claude Code asks an http server again five times when it is gone, about half a minute in all, and then
// waits for a person to press Reconnect. cut0 can take longer than that to start, so every update cut off
// each chat that was open. This program holds the chat's side open. It passes each message on to the cut0
// of its key folder (POST /mcp) and keeps no state of cut0's, so it does not care which cut0 answers next.
//
// The key is read from the key folder for each message (agent-loop/connection.mjs) and goes only to what
// shows that it knows it (lead-door.mjs): it is in no command line, no setting and no message here. Since
// that question comes first, a cut0 that is not there was sent nothing, and the message can wait for it.
// Once a message is out and its answer is lost, only what leaves nothing behind is asked again.
//
// In a program that runs no hooks of cut0's, or none that were seen yet, what the chat has to know comes with
// the answers of its tools: the short brief with the first, then what is wrong with a version it saved and what
// the owner decided since (agent-loop/loop.mjs version_faults, beside). It is heard once the answer is written.
import crypto from 'node:crypto';
import { Said, lastPort } from './cli-said.mjs';
import { askAsLead } from './lead-door.mjs';
import { readKey, toldBeside } from './agent-loop/connection.mjs';
import { startLine } from './agent-loop/lines.mjs';
import { readRecord } from './key-folder.mjs';
import { folderHolder } from './folder-lock.mjs';

// In ms. every: between two looks for a cut0 that is gone. starting: the most a question waits for one that
// is starting, under the two minutes after which Claude Code puts a call aside. gone: the same when none is
// there, as between the stop and the start of an update. rest: how long after that nothing waits. open: the
// most the chat's own first questions wait for an answer. watch: the longest between two looks nobody waits
// for. list: how old the list of tools may be. beside: the most an answer waits for what is said with it.
export const LIMITS = { every: 1000, starting: 100000, gone: 20000, rest: 60000, open: 8000, watch: 15000, list: 600000, beside: 1500 };
// The tools that leave nothing behind and count nothing.
const READS = new Set(['find', 'read', 'read_many', 'brief', 'board_inbox', 'lane_resume']);
const onlyReads = (m) => m.method !== 'tools/call' || READS.has(m.params?.name);
const VERSION_OF = 'io.modelcontextprotocol/protocolVersion';
const MOST = 64 * 1024 * 1024; // of one line, in bytes
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

const NOTHING = 'nothing was asked and nothing was written';
export const SAID = {
  starting: (doing) => `cut0 is still starting on this Mac, so ${NOTHING}. ${doing ? `${doing} ` : ''}Ask again in a minute. Nothing has to be reconnected.`,
  busy: `cut0 runs on this Mac and did not answer, so ${NOTHING}. Ask again in a minute. Nothing has to be reconnected.`,
  gone: (start) => `cut0 is not running on this Mac, so ${NOTHING}. Go on without it: this finds cut0 again by itself once it runs, and nothing has to be reconnected. To start it: ${start}`,
  lost: 'cut0 stopped before it answered, so this may have been written or not. It was not sent a second time. Look for it first, and send it again only if it is not there.',
  ended: (lane) => `cut0 has no key for ${lane} any more, so ${NOTHING}: this chat was disconnected, or cut0's lines were taken out of its settings. Tell the person. They connect it again in cut0, and nothing has to be restarted here.`,
  other: (api) => `What answers at ${api} is not the cut0 this chat belongs to, so its key was not sent, ${NOTHING}.`,
};

// Between a chat and cut0. write: a message for the chat. ask, limits: for the tests.
export function createChatLine({ keyDir, lane, write, limits = LIMITS, ask = askAsLead }) {
  const open = new Map();   // the questions without an answer yet, by id: { dropped }
  let version = null;       // the revision agreed on in initialize, which the later requests carry
  let session = null;       // and the session id cut0 gave, when the chat shows views (mcp.mjs)
  let lists = null;         // the chat's own question for the tools, to ask it again
  let tools = null;         // the tools as the chat has them, and when cut0 last said so
  let listAt = 0;
  let sitting = `mcp-${crypto.randomUUID()}`; // this chat, from its start to its end
  let restUntil = 0;
  let watching = false;
  let ended = false;
  let liveApi = null; // last endpoint that proved this chat's key

  function headersOf({ method, params }) {
    const plain = (s) => (/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(s) ? s : `=?base64?${Buffer.from(String(s)).toString('base64')}?=`);
    const own = params?._meta?.[VERSION_OF];
    const name = method === 'tools/call' ? params?.name : method === 'resources/read' ? params?.uri : undefined;
    return {
      ...(own !== undefined ? { 'mcp-protocol-version': plain(own), 'mcp-method': plain(method), ...(name !== undefined ? { 'mcp-name': plain(name) } : {}) }
        : version ? { 'mcp-protocol-version': version } : {}),
      ...(session ? { 'mcp-session-id': session } : {}),
    };
  }

  function classify(api, r) {
    // One that says it is still starting (starting-page.mjs) was sent nothing: the same wait is for it.
    if (r.why === 'none' || r.why === 'starting') return { why: 'none', sent: r.sent === true, starting: r.why === 'starting' };
    if (r.why === 'unknown' || r.status === 401) return { why: 'ended', line: SAID.ended(lane) };
    if (r.why) return { why: r.why, line: SAID.other(api) };
    if (r.out?.jsonrpc === '2.0') { liveApi = api; return { body: r.out, headers: r.headers }; }
    if ([502, 503, 504].includes(r.status)) return { why: 'none', sent: true };
    return { why: 'refused', line: r.out?.line ?? `cut0 could not answer (${r.status}).` };
  }

  // One message to cut0: { body } as it answered, or { line } for the chat, with why 'none' when it is worth
  // another try; sent when the message had gone out. On failure before the request was delivered, checks the
  // daemon's live lock port and stored key API so port rebinds recover without dropping mid-edit calls.
  async function send(msg, waitMs = 0) {
    const key = readKey(keyDir, lane);
    if (!key) return { why: 'ended', line: SAID.ended(lane) };
    const reqOpts = { method: 'POST', route: '/mcp', body: msg, lane, waitMs, headers: headersOf(msg) };
    const port = lastPort(keyDir);
    const primary = port ? `http://127.0.0.1:${port}` : key.api;
    const first = await ask(primary, key.token, reqOpts);
    const out = classify(primary, first);
    if (out.body || first.sent === true || (out.why === 'refused')) return out;
    // Nothing was delivered yet: check whether cut0 rebound to another port or is actively starting elsewhere.
    const has = await holder();
    const alts = [];
    const addAlt = (u) => { if (typeof u === 'string' && u && u !== primary && !alts.includes(u)) alts.push(u); };
    if (has?.port && ['up', 'starting'].includes(has.state)) addAlt(`http://127.0.0.1:${has.port}`);
    const freshPort = lastPort(keyDir);
    if (freshPort) addAlt(`http://127.0.0.1:${freshPort}`);
    addAlt(key.api);
    for (const alt of alts) {
      const r = await ask(alt, key.token, reqOpts);
      const next = classify(alt, r);
      if (next.body || r.sent === true) return next;
      if (next.why === 'none' && next.starting) return next;
    }
    // If another program took the old port while cut0 is actively starting or restarting, wait for cut0.
    if (['other', 'older'].includes(out.why) && has?.state === 'starting') return { why: 'none', sent: false, starting: true };
    return out;
  }

  // The same, with bounded exponential-backoff wait for a cut0 that is gone, restarting, or rebinding ports.
  async function passed(msg, w) {
    const began = Date.now();
    let r = await send(msg);
    let lost = r.sent ? 1 : 0;
    let delay = Math.min(limits.every, 200);
    while (r.why === 'none') {
      if (lost && (!onlyReads(msg) || lost > 1)) return { line: SAID.lost };
      const has = await holder();
      const there = r.starting || ['starting', 'up'].includes(has?.state);
      if (Date.now() - began >= (there ? limits.starting : Date.now() < restUntil ? 0 : limits.gone)) {
        if (!there) restUntil = Date.now() + limits.rest;
        watch();
        return { line: !there ? SAID.gone(startLine(keyDir)) : !r.starting && has.state === 'up' ? SAID.busy : SAID.starting(has?.doing) };
      }
      await sleep(delay);
      delay = Math.min(limits.every, Math.max(delay, Math.round(delay * 1.8)));
      if (w.dropped || ended) return {};
      r = await send(msg);
      if (r.sent) lost++;
    }
    if (!r.why) { restUntil = 0; if (Date.now() - listAt > limits.list) watch(0); }
    return r;
  }
  async function holder() {
    const data = readRecord(keyDir)?.data;
    return data ? folderHolder(data).catch(() => null) : null;
  }

  // What cut0 would answer by itself to what a chat asks as it opens: it never waits for cut0.
  async function byItself(msg) {
    const { handleMcp, TOOLS } = await import('./mcp.mjs');
    if (msg.method === 'tools/list' && tools) return { body: { jsonrpc: '2.0', id: msg.id, result: { ...(msg.params?._meta?.[VERSION_OF] ? { resultType: 'complete' } : {}), tools } } };
    const toolsFor = ({ views }) => TOOLS.map((t) => t.name).filter((n) => views || n !== 'open_shown');
    return handleMcp({ msg, headers: headersOf(msg), ctx: {}, door: { toolsFor } });
  }
  async function opening(msg) {
    if (msg.method === 'initialize') { version = session = null; sitting = `mcp-${crypto.randomUUID()}`; }
    if (msg.method === 'tools/list') lists = msg;
    let r = await send(msg, limits.open);
    const said = !!r.body;
    if (!said) { r = await byItself(msg); watch(); }
    const { result } = r.body;
    if (msg.method === 'initialize' && result) {
      version = result.protocolVersion;
      session = r.headers?.['mcp-session-id'] ?? null;
      result.capabilities.tools = { listChanged: true };
    }
    if (msg.method === 'tools/list' && result?.tools) { tools = result.tools; if (said) listAt = Date.now(); }
    return r;
  }

  // What the chat has to know, put with the answer of a tool: what says it was printed, or null. Some programs
  // give the model the text of an answer and some its fields, so it stands in both.
  async function besides(msg, result) {
    const cwd = msg.method === 'tools/call' && Array.isArray(result?.content) ? toldBeside(keyDir, lane) : null;
    const key = cwd && readKey(keyDir, lane);
    if (!key) return null;
    const port = lastPort(keyDir);
    const api = liveApi ?? (port ? `http://127.0.0.1:${port}` : key.api);
    const loop = (route, body) => ask(api, key.token, { method: 'POST', route: `/api/tools/${route}`, body, lane, waitMs: limits.beside }).catch(() => ({ why: 'none' }));
    const r = await loop('version_faults', { session: sitting, at: 'step', cwd, beside: true });
    if (r.why || r.status !== 200 || !r.out?.text) return null;
    result.content.push({ type: 'text', text: r.out.text });
    if (result.structuredContent && typeof result.structuredContent === 'object') result.structuredContent.from_cut0 = r.out.text;
    return () => loop('turn_news', { heard: r.out.heard });
  }

  // Looks for a cut0 that was gone, then whether its tools are those the chat has: when not, the chat is
  // told to ask for them. It asks nothing else, and ends with the first answer.
  async function watch(first = limits.every) {
    if (watching) return;
    watching = true;
    for (let ms = first; !ended; ms = Math.min(limits.watch, Math.max(limits.every, ms * 1.5))) {
      await sleep(ms);
      if (ended) break;
      const r = await send({ ...(lists ?? { jsonrpc: '2.0', method: 'tools/list' }), id: `cut0-${crypto.randomUUID()}` }, limits.open).catch(() => ({ why: 'none' }));
      if (r.why === 'none' || r.why === 'refused') continue;
      if (!r.body) break;
      listAt = Date.now();
      const now = r.body.result?.tools;
      if (now && tools && JSON.stringify(now) !== JSON.stringify(tools)) { tools = now; if (version) write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }); }
      break;
    }
    watching = false;
  }

  function refusal(msg, line) {
    if (msg.method !== 'tools/call') return { jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: line } };
    return { jsonrpc: '2.0', id: msg.id, result: { ...(msg.params?._meta?.[VERSION_OF] ? { resultType: 'complete' } : {}), content: [{ type: 'text', text: line }], isError: true } };
  }

  return {
    // One message of the chat's, as it came. Resolves when it is answered.
    async take(text) {
      let msg;
      try { msg = JSON.parse(text); } catch { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the line is not JSON.' } }); return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) { write({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Send one JSON-RPC message a line.' } }); return; }
      if (msg.id === undefined || typeof msg.method !== 'string') {
        // A question the chat takes back is never sent, if it waited, and gets no answer.
        const w = msg.method === 'notifications/cancelled' && open.get(msg.params?.requestId);
        if (w) w.dropped = true;
        return;
      }
      const w = { dropped: false };
      open.set(msg.id, w);
      try {
        const r = msg.method === 'ping' ? { body: { jsonrpc: '2.0', id: msg.id, result: {} } }
          : ['initialize', 'server/discover', 'tools/list'].includes(msg.method) ? await opening(msg) : await passed(msg, w);
        const said = w.dropped || ended ? null : await besides(msg, r.body?.result);
        if (!w.dropped && !ended && (r.body || r.line)) { write(r.body ?? refusal(msg, r.line)); await said?.(); }
      } catch (e) {
        if (!w.dropped && !ended) write(refusal(msg, `cut0's own program for this chat failed: ${e.message}`));
      } finally { open.delete(msg.id); }
    },
    // The chat is gone: what waits is never sent.
    end() { ended = true; },
  };
}

// The messages in what comes in, one a line. Not readline: it ends a line at other marks too, which the
// words in a message may hold.
export async function eachLine(input, take) {
  let parts = [];
  let size = 0;
  for await (const chunk of input) {
    let from = 0;
    for (let at; (at = chunk.indexOf(10, from)) >= 0; from = at + 1) {
      const text = Buffer.concat([...parts, chunk.subarray(from, at)]).toString('utf8').trim();
      parts = []; size = 0;
      if (text) take(text);
    }
    if (from < chunk.length) { parts.push(chunk.subarray(from)); size += chunk.length - from; }
    if (size > MOST) throw new Said('A message for cut0 is too long.');
  }
}

export async function serveChat(a, { keysOf, input = process.stdin, output = process.stdout }) {
  const keyDir = await keysOf(a);
  const lane = typeof a.lane === 'string' ? a.lane : (await import('./setup/call.mjs')).chatOf(keyDir, process.cwd());
  if (!lane) throw new Said('Say which chat this is for: cut0 mcp --lane <chat>. A chat runs this by itself, nobody else needs it.');
  const line = createChatLine({ keyDir, lane, write: (m) => output.write(`${JSON.stringify(m)}\n`) });
  output.on('error', () => process.exit(0));
  await eachLine(input, (text) => { line.take(text); });
  line.end();
  return 0;
}
