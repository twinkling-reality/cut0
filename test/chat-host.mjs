// A small chat host that keeps to the MCP Apps specification (2026-01-26) and lets nothing past that
// it does not allow, to hold the view of chat-view.mjs against. It is the host for tests and
// pictures only: it never talks to a real chat, and answers on 127.0.0.1 alone.
//
// Like a chat in a browser it has three parts, each on its own origin or inside the last one:
//   the chat page          the host itself: one answer of an agent with the tool's view in it
//   the sandbox page       another port: it asks for the view's page, loads it, and passes messages
//   the view's own frame   the server's page, served with a content policy made from what the
//                          resource asks for (_meta.ui.csp), and the default policy otherwise
// It speaks MCP to cut0 itself, with the chat's token, which no page here ever holds.
//
// `log` keeps every message between host and view in order, as { from, method, id, params | result |
// error }; `faults` every one the specification does not allow, in words. A test reads both.
import http from 'node:http';
import { request } from './helpers.mjs';

const P = 'io.modelcontextprotocol/';
const UI = 'io.modelcontextprotocol/ui';
const MIME = 'text/html;profile=mcp-app';
export const SPEC = '2026-01-26';

// ---------- MCP ----------

// A client of cut0 as a chat has one. views: whether it says it shows views. legacy: the revision
// with initialize and a session, else the one where each request says it all.
export function mcpClient({ api, token, views = true, legacy = false }) {
  const extensions = views ? { [UI]: { mimeTypes: [MIME] } } : undefined;
  const capabilities = extensions ? { extensions } : {};
  const clientInfo = { name: 'test-chat', version: '1' };
  let n = 0;
  let session = null;
  let answered = null;
  async function send(method, params = {}) {
    const meta = { [`${P}protocolVersion`]: '2026-07-28', [`${P}clientInfo`]: clientInfo, [`${P}clientCapabilities`]: capabilities };
    const headers = { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' };
    if (legacy) { if (answered) headers['mcp-protocol-version'] = '2025-11-25'; if (session) headers['mcp-session-id'] = session; } else {
      Object.assign(headers, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method });
      if (method === 'tools/call') headers['mcp-name'] = params.name;
      if (method === 'resources/read') headers['mcp-name'] = params.uri;
    }
    const r = await request(`${api}/mcp`, { method: 'POST', headers, body: { jsonrpc: '2.0', id: ++n, method, params: legacy ? params : { ...params, _meta: meta } } });
    if (r.headers['mcp-session-id']) session = r.headers['mcp-session-id'];
    if (r.json?.error) throw Object.assign(new Error(r.json.error.message), { code: r.json.error.code });
    if (!r.json?.result) throw new Error(`${method}: ${r.status} ${r.text}`);
    return r.json.result;
  }
  return {
    send, capabilities, session: () => session,
    async hello() { answered = await (legacy ? send('initialize', { protocolVersion: '2025-11-25', capabilities, clientInfo }) : send('server/discover')); return answered; },
    list: async () => (await send('tools/list')).tools,
    call: (name, args) => send('tools/call', { name, arguments: args }),
    read: (uri) => send('resources/read', { uri }),
  };
}

// The policy of the view's frame, as the specification builds it: nothing from anywhere but what the
// resource asked for, and what it asked for only as whole origins.
export function policyOf(csp = null, { block = [] } = {}) {
  const ok = (list) => (Array.isArray(list) ? list : []).filter((x) => /^(https?|wss?):\/\/(\*\.)?[\w.-]+(:\d+)?$/.test(x) && !block.some((b) => x.includes(b)));
  const res = ok(csp?.resourceDomains).join(' ');
  const con = ok(csp?.connectDomains).join(' ');
  return [
    "default-src 'none'", `script-src 'self' 'unsafe-inline' ${res}`, `style-src 'self' 'unsafe-inline' ${res}`, `img-src 'self' data: ${res}`, `font-src 'self' ${res}`, `media-src 'self' data: ${res}`,
    con ? `connect-src 'self' ${con}` : "connect-src 'none'", ok(csp?.frameDomains).length ? `frame-src ${ok(csp.frameDomains).join(' ')}` : "frame-src 'none'", "object-src 'none'",
    ok(csp?.baseUriDomains).length ? `base-uri ${ok(csp.baseUriDomains).join(' ')}` : "base-uri 'self'",
  ].map((x) => x.trim()).join('; ');
}

// ---------- the pages ----------

// The chat page. Its script is the host's side of the protocol: it answers the view, tells it things
// only once it said it is ready, and hands everything to the test's log.
const CHAT = (o) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>A chat</title>
<style>
:root { color-scheme: ${o.theme}; }
body { margin: 0; background: ${o.theme === 'dark' ? '#262624' : '#ffffff'}; color: ${o.theme === 'dark' ? '#e8e6df' : '#1f1e1c'}; font: 15px/23px -apple-system, system-ui, sans-serif; }
main { width: ${o.width}px; margin: 0 auto; padding: 28px 0 40px; }
.me { margin: 0 0 22px auto; width: fit-content; max-width: 80%; padding: 9px 14px; border-radius: 14px; background: ${o.theme === 'dark' ? '#141413' : '#f0eee6'}; }
p { margin: 0 0 14px; } iframe { display: block; width: 100%; height: 0; border: 0; background: transparent; }
.after { margin-top: 18px; }
</style><main><p class="me">${o.asked}</p><p>${o.said}</p><iframe id="view" src="${o.sandbox}/?chat=${encodeURIComponent(o.self)}" sandbox="allow-scripts allow-same-origin" allow="autoplay"></iframe>${o.after ? `<p class="after">${o.after}</p>` : ''}</main>
<script>
const O = ${JSON.stringify({ theme: o.theme, args: o.args, links: o.links, name: o.name }).replace(/</g, '\\u003c')};
const frame = document.getElementById('view');
const box = new URL(frame.src).origin;
let turn = 0;
const keep = (m) => fetch('/log', { method: 'POST', body: JSON.stringify({ turn: turn++, m }) });
const send = (m) => { keep({ from: 'host', ...m }); frame.contentWindow.postMessage({ jsonrpc: '2.0', ...m }, box); };
let asked = false, ready = false, answered;
const result = fetch('/result').then((r) => r.json());
const CAN = { ...(O.links ? { openLinks: {} } : {}), serverTools: {}, logging: {} };
window.hostSends = send;
async function heard(m) {
  keep({ from: 'view', ...m });
  const answer = (result) => send({ id: m.id, result });
  const no = (code, message) => send({ id: m.id, error: { code, message } });
  if (m.method === undefined) return;
  if (m.method === 'ui/initialize') {
    asked = true;
    return answer({ protocolVersion: '${SPEC}', hostInfo: { name: 'test-chat', version: '1' }, hostCapabilities: CAN,
      hostContext: { theme: O.theme, displayMode: 'inline', availableDisplayModes: ['inline'], platform: 'web', containerDimensions: { width: frame.clientWidth, maxHeight: 6000 } } });
  }
  if (m.method === 'ui/notifications/initialized') {
    ready = true;
    send({ method: 'ui/notifications/tool-input', params: { arguments: O.args } });
    const r = await result;
    send({ method: 'ui/notifications/tool-result', params: r });
    return;
  }
  if (m.method === 'ui/notifications/size-changed') { frame.style.height = m.params.height + 'px'; return; }
  if (m.method === 'tools/call') { const r = await fetch('/call', { method: 'POST', body: JSON.stringify(m.params) }).then((x) => x.json()); return r.error ? no(r.error.code, r.error.message) : answer(r.result); }
  if (m.method === 'ui/open-link') return O.links ? answer({}) : no(-32601, 'This host opens no links');
  if (m.id !== undefined) no(-32601, 'Method not found: ' + m.method);
}
addEventListener('message', (ev) => { if (ev.source === frame.contentWindow && ev.origin === box && ev.data && ev.data.jsonrpc === '2.0') heard(ev.data); });
</script></html>`;

// The sandbox page: the view's frame inside it, and nothing but messages through it. opaque: the
// view's frame has no origin of its own, as in hosts that give it none.
const SANDBOX = (o) => `<!doctype html><html lang="en"><meta charset="utf-8"><style>:root { color-scheme: ${o.theme}; } body { margin: 0; background: transparent; } iframe { display: block; width: 100%; height: 100vh; border: 0; background: transparent; }</style>
<iframe id="app" src="/app" sandbox="allow-scripts${o.opaque ? '' : ' allow-same-origin'}" allow="autoplay"></iframe>
<script>
const chat = new URLSearchParams(location.search).get('chat');
const app = document.getElementById('app');
addEventListener('message', (ev) => {
  if (ev.source === app.contentWindow) parent.postMessage(ev.data, chat);
  else if (ev.source === parent && ev.origin === chat) app.contentWindow.postMessage(ev.data, '*');
});
</script></html>`;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

// One chat on this Mac with one call of show_footage in it. `client`: from mcpClient. options:
// theme, width, block (hosts the frame may not load from though the view asks: a chat that lets
// no pictures through), links (whether it opens links), opaque, result (an answer to show in place of
// calling the tool).
export async function startChat({ client, args, theme = 'light', width = 620, block = [], links = true, opaque = false, result = null, asked = 'Which of these open the film best?', said = 'These are the ones I would look at first.', after = '' }) {
  const log = [];
  const faults = [];
  const fault = (text) => faults.push(text);
  const hello = await client.hello();
  if (!hello.capabilities?.extensions?.[UI]?.mimeTypes?.includes(MIME)) fault('the server does not say it has views');
  const tools = await client.list();
  const tool = tools.find((t) => t.name === 'show_footage');
  const uri = tool?._meta?.ui?.resourceUri;
  if (!uri?.startsWith('ui://')) throw new Error('show_footage names no view');
  const page = (await client.read(uri)).contents[0];
  if (page.uri !== uri || page.mimeType !== MIME || typeof page.text !== 'string' || !/^<!doctype html>/i.test(page.text)) fault('the view is not a page of the kind the specification names');
  const answer = result ?? await client.call('show_footage', args);

  // What the specification lets a view say, and when.
  let state = 'loading';
  // The page numbers what it logs: kept in that order, whichever reached here first.
  const late = new Map();
  let turn = 0;
  function check(m) {
    if (m.from !== 'view') return;
    if (m.method === undefined) return;
    if (state === 'loading') {
      if (m.method !== 'ui/initialize') return fault(`${m.method} came before ui/initialize`);
      const p = m.params;
      if (m.id === undefined) fault('ui/initialize is a request: it has no id');
      if (p?.protocolVersion !== SPEC) fault('ui/initialize names no protocolVersion this host knows');
      if (!isObj(p?.appInfo) || typeof p.appInfo.name !== 'string' || typeof p.appInfo.version !== 'string') fault('ui/initialize has no appInfo');
      if (!isObj(p?.appCapabilities)) fault('ui/initialize has no appCapabilities');
      state = 'asked';
      return undefined;
    }
    if (state === 'asked') {
      if (m.method !== 'ui/notifications/initialized') return fault(`${m.method} came before ui/notifications/initialized`);
      if (!log.some((x) => x.from === 'host' && x.result?.hostContext)) fault('the view said it was ready before it had the answer to ui/initialize');
      if (m.id !== undefined) fault('ui/notifications/initialized is no request');
      state = 'ready';
      return undefined;
    }
    if (m.method === 'ui/notifications/size-changed') {
      if (m.id !== undefined || !(m.params?.height >= 0) || !(m.params?.width >= 0)) fault('size-changed has no width and height');
    } else if (m.method === 'tools/call') {
      if (m.id === undefined || typeof m.params?.name !== 'string') fault('tools/call has no id or no name');
    } else if (m.method === 'ui/open-link') {
      if (m.id === undefined || typeof m.params?.url !== 'string') fault('ui/open-link has no id or no url');
    } else if (!['ping', 'notifications/message', 'ui/message', 'ui/request-display-mode', 'ui/update-model-context', 'resources/read'].includes(m.method)) fault(`no message ${m.method} in the specification`);
    return undefined;
  }
  // A view calls only tools that say the view may.
  async function callFor(p) {
    const t = tools.find((x) => x.name === p.name);
    const seen = t?._meta?.ui?.visibility ?? ['model', 'app'];
    if (!t || !seen.includes('app')) { fault(`the view called ${p.name}, which is not for views`); return { error: { code: -32602, message: `${p.name} is not for this view` } }; }
    try { return { result: await client.call(p.name, p.arguments) }; } catch (e) { return { error: { code: e.code ?? -32603, message: e.message } }; }
  }

  const body = (req) => new Promise((yes) => { let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => yes(s)); });
  const html = (res, text, headers = {}) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(text); };
  const json = (res, x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
  const listen = (handler) => new Promise((yes) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => yes(s)); });
  const box = await listen((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/app') return html(res, page.text, { 'content-security-policy': policyOf(page._meta?.ui?.csp, { block }) });
    return p === '/' ? html(res, SANDBOX({ theme, opaque })) : (res.writeHead(404), res.end());
  });
  const chat = await listen(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/') return html(res, CHAT({ theme, width, args, links, asked, said, after, name: 'show_footage', sandbox: `http://127.0.0.1:${box.address().port}`, self: `http://127.0.0.1:${chat.address().port}` }));
    if (p === '/log') {
      const x = JSON.parse(await body(req));
      late.set(x.turn, x.m);
      for (let m; (m = late.get(turn)); turn++) { late.delete(turn); log.push(m); check(m); }
      return json(res, {});
    }
    if (p === '/result') return json(res, answer);
    if (p === '/call') return json(res, await callFor(JSON.parse(await body(req))));
    res.writeHead(404);
    return res.end();
  });
  return {
    url: `http://127.0.0.1:${chat.address().port}/`, log, faults, tools, page, answer, appUrl: `http://127.0.0.1:${box.address().port}/app`,
    said: (from) => log.filter((m) => m.from === from && m.method).map((m) => m.method),
    close: async () => { for (const s of [chat, box]) { s.closeAllConnections(); await new Promise((r) => s.close(r)); } },
  };
}

// That chat in a browser (cdp.mjs): `view(code)` runs in the view's own frame.
export async function openChat(chrome, chat, { width = 900, height = 900, scale = 2 } = {}) {
  const tab = await chrome.tab();
  const contexts = new Map();
  tab.on('Runtime.executionContextCreated', ({ context }) => contexts.set(context.id, context));
  tab.on('Runtime.executionContextDestroyed', ({ executionContextId }) => contexts.delete(executionContextId));
  const problems = [];
  tab.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => problems.push(e.exception?.description ?? e.text));
  const frames = new Map();
  tab.on('Page.frameNavigated', ({ frame }) => frames.set(frame.id, frame.url));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await tab.navigate(chat.url);
  async function view(expression) {
    const ctx = [...contexts.values()].filter((c) => frames.get(c.auxData?.frameId) === chat.appUrl && c.auxData?.isDefault).at(-1);
    if (!ctx) throw new Error('the view has no frame yet');
    const r = await tab.send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, contextId: ctx.id, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  const until = async (expression, what = expression, ms = 30000) => {
    for (const end = Date.now() + ms; ;) {
      const v = await view(expression).catch(() => null);
      if (v) return v;
      if (Date.now() > end) throw new Error(`never: ${what}`);
      await new Promise((r) => { setTimeout(r, 60); });
    }
  };
  // Where something in the view is on the page, and a press of the mouse there.
  const place = async (selector, n = 0) => {
    const outer = await tab.evaluate('(() => { const r = document.getElementById("view").getBoundingClientRect(); return { x: r.left, y: r.top }; })()');
    const r = await view(`const e = document.querySelectorAll(${JSON.stringify(selector)})[${n}]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height };`);
    if (!r) throw new Error(`nothing is ${selector}`);
    return { x: outer.x + r.x, y: outer.y + r.y, w: r.w, h: r.h };
  };
  const move = (x, y) => tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  async function press(selector, n = 0) {
    const p = await place(selector, n);
    const at = { x: p.x + p.w / 2, y: p.y + p.h / 2, button: 'left', clickCount: 1 };
    await move(at.x, at.y);
    await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
  }
  const shot = async () => {
    const tall = await tab.evaluate('Math.ceil(document.querySelector("main").getBoundingClientRect().bottom)');
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: Math.max(200, tall), deviceScaleFactor: scale, mobile: false });
    await new Promise((r) => { setTimeout(r, 250); });
    return Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  };
  return { tab, view, until, press, place, move, shot, problems, close: () => tab.send('Page.close').catch(() => {}) };
}
