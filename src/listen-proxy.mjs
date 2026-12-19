// cut0's proxy for the pages it plays: every connection of cut0's player and cut0's Chrome goes
// through it. It resolves the host itself, refuses one that is not public (listen-address.mjs),
// and connects to the address it checked, so a name that answers differently a moment later (DNS
// rebinding) cannot reach this Mac or the local network. It serves CONNECT (https, wss, and all
// of the player's traffic), plain http requests in absolute form, and websocket upgrades over
// http.
//
// Only the two engines of one listen may use it: it listens on 127.0.0.1 on a port of its own,
// for that listen alone, and every request must carry the listen's own secret as proxy
// credentials (user "cut0"). Every field is checked before use and every error is caught inside,
// so nothing a client sends can end the daemon.
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { publicAddresses } from './listen-address.mjs';

const MAX_CONNECTIONS = 256;
const MAX_UNAUTH = 32;
const UNAUTH_TIMEOUT_MS = 2000;

// "host:port" from a CONNECT line, with the port a whole number from 1 to 65535; else null.
export function hostPort(text) {
  const m = /^\[([0-9a-fA-F:.%a-zA-Z]+)\]:(\d{1,5})$/.exec(text ?? '') ?? /^([^:[\]\s/@]+):(\d{1,5})$/.exec(text ?? '');
  if (!m) return null;
  const port = Number(m[2]);
  return port >= 1 && port <= 65535 ? { host: m[1], port } : null;
}
// An absolute http URL's host and port, checked the same way; else null.
function target(raw) {
  let u = null;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' || u.username || u.password) return null;
  const port = Number(u.port || 80);
  return port >= 1 && port <= 65535 && u.hostname ? { u, host: u.hostname, port } : null;
}

// testHost ("127.0.0.1:<port>", the real-tap tests only) is then the one place the proxy connects
// to: everything else is refused, so a test never reaches past this Mac. connect is the socket
// layer, for tests that guard it.
// onRequest({ host, port, authorised, permitted }) hears every request that names a target, for tests.
export async function startProxy({ lookup, testHost = null, connect = net.connect, log = () => {}, onRefused = () => {}, onRequest = () => {}, unauthTimeoutMs = UNAUTH_TIMEOUT_MS } = {}) {
  const secret = crypto.randomBytes(24).toString('base64url');
  const expected = `Basic ${Buffer.from(`cut0:${secret}`).toString('base64')}`;
  const sockets = new Set();
  const unauth = new Map();
  const dropUnauth = (s) => {
    const t = unauth.get(s);
    if (t) { clearTimeout(t); unauth.delete(s); }
  };
  const watchUnauth = (s) => {
    if (unauth.has(s)) return;
    while (unauth.size >= MAX_UNAUTH) {
      const oldest = unauth.keys().next().value;
      dropUnauth(oldest);
      try { oldest.destroy(); } catch { /* gone */ }
    }
    const timer = setTimeout(() => { dropUnauth(s); try { s.destroy(); } catch { /* gone */ } }, unauthTimeoutMs);
    timer.unref();
    unauth.set(s, timer);
  };
  const opts = { ...(lookup ? { lookup } : {}), testHost };
  const heard = (req, t) => { try { onRequest({ host: t?.host ?? null, port: t?.port ?? null, authorised: checkAuth(req), permitted: !permit || (!!t && !!permit(t.host, t.port)) }); } catch { /* a listener's own error */ } };
  const allowed = (req) => {
    const ok = checkAuth(req);
    if (ok && req.socket) dropUnauth(req.socket);
    return ok;
  };
  const checkAuth = (req) => {
    const got = Buffer.from(String(req.headers['proxy-authorization'] ?? ''));
    const want = Buffer.from(expected);
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  };
  // permit(host, port), when set, names the targets the engine itself asked for; others go nowhere.
  let permit = null;
  // The address to connect to, or null (refused).
  const resolve = async (host, port) => {
    try {
      if (permit && !permit(host, port)) throw new Error('not asked for by the page');
      if (testHost && `${host}:${port}` !== testHost) throw new Error('not the test host');
      return (await publicAddresses(host, port, opts))[0];
    } catch { try { onRefused(host); } catch { /* ignore */ } return null; }
  };
  const track = (s) => { sockets.add(s); s.on('close', () => { sockets.delete(s); dropUnauth(s); }); s.on('error', () => {}); };
  // A tunnel from a client socket to addr:port, or a refusal; never a throw.
  const tunnel = (client, addr, port, first) => {
    let up;
    try { up = connect({ host: addr, port }); } catch { client.destroy(); return; }
    track(up);
    up.once('connect', () => { try { first(up); up.pipe(client); client.pipe(up); } catch { up.destroy(); client.destroy(); } });
    up.on('close', () => client.destroy());
    up.on('error', () => client.destroy());
    client.on('close', () => up.destroy());
  };
  const deny = (client, status = '403 Forbidden') => {
    try {
      client.end(
        `HTTP/1.1 ${status}\r\nConnection: close\r\n${status.startsWith('407') ? 'Proxy-Authenticate: Basic realm="cut0"\r\n' : ''}\r\n`,
        () => client.destroy(),
      );
    } catch { client.destroy(); }
  };

  const server = http.createServer((req, res) => {
    (async () => {
      const t = target(req.url);
      heard(req, t);
      if (!allowed(req)) {
        const sock = req.socket;
        res.writeHead(407, { 'proxy-authenticate': 'Basic realm="cut0"', connection: 'close' }).end(() => sock?.destroy());
        return;
      }
      const addr = t && await resolve(t.host, t.port);
      if (!addr) { res.writeHead(403).end(); return; }
      const headers = { ...req.headers };
      for (const k of Object.keys(headers)) if (k.startsWith('proxy-')) delete headers[k];
      const out = http.request({ host: addr, port: t.port, method: req.method, path: `${t.u.pathname}${t.u.search}`, headers, setHost: false, createConnection: (o) => connect({ host: addr, port: t.port }) }, (r) => {
        // A site may answer with a status no answer may have; it gets the proxy's own instead.
        try { res.writeHead(r.statusCode, r.headers); } catch { r.destroy(); if (!res.headersSent) res.writeHead(502); res.end(); return; }
        r.pipe(res);
      });
      out.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      req.pipe(out);
    })().catch(() => { try { res.destroy(); } catch { /* gone */ } });
  });
  server.on('connect', (req, client, head) => {
    track(client);
    (async () => {
      const t = hostPort(req.url);
      heard(req, t);
      if (!allowed(req)) { deny(client, '407 Proxy Authentication Required'); return; }
      const addr = t && await resolve(t.host, t.port);
      if (!addr) { deny(client); return; }
      tunnel(client, addr, t.port, (up) => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head?.length) up.write(head); });
    })().catch(() => client.destroy());
  });
  server.on('upgrade', (req, client, head) => {
    track(client);
    (async () => {
      const t = target(req.url);
      heard(req, t);
      if (!allowed(req)) { deny(client, '407 Proxy Authentication Required'); return; }
      const addr = t && await resolve(t.host, t.port);
      if (!addr) { deny(client); return; }
      tunnel(client, addr, t.port, (up) => {
        const lines = [`${req.method} ${t.u.pathname}${t.u.search} HTTP/1.1`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) if (!/^proxy-/i.test(req.rawHeaders[i])) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
        up.write(`${lines.join('\r\n')}\r\n\r\n`);
        if (head?.length) up.write(head);
      });
    })().catch(() => client.destroy());
  });
  server.on('connection', (s) => { track(s); watchUnauth(s); });
  server.on('clientError', (e, s) => {
    try {
      if (s.writable) s.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n', () => s.destroy());
      else s.destroy();
    } catch { s.destroy(); }
  });
  server.on('error', (e) => log(`listen: proxy: ${e.message}`));
  server.maxConnections = MAX_CONNECTIONS;
  server.headersTimeout = 10000;
  server.requestTimeout = 30000;
  await new Promise((r, j) => { server.once('error', j); server.listen(0, '127.0.0.1', r); });
  const { port } = server.address();
  log(`listen: proxy on 127.0.0.1:${port}`);
  return {
    port,
    user: 'cut0',
    secret,
    // Set by cut0's Chrome: only hosts its page and the page's workers asked for, as DevTools saw.
    set permit(f) { permit = typeof f === 'function' ? f : null; },
    async close() {
      for (const s of [...unauth.keys()]) dropUnauth(s);
      for (const s of sockets) s.destroy();
      await new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); });
    },
  };
}
