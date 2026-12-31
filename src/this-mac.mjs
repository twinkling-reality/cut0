// A request to a program on this Mac that may carry pictures of the footage, and to nowhere else. What
// counts is the address it connects to, looked at once the connection stands and before anything is
// written on it, not the name it was given. An answer that sends on to another address is not followed.
import http from 'node:http';
import net from 'node:net';

const own = new net.BlockList();
own.addSubnet('127.0.0.0', 8, 'ipv4');
own.addAddress('::1', 'ipv6');
const NAMES = ['127.0.0.1', 'localhost', '[::1]'];
const ANSWER_MAX = 8 * 1024 * 1024;

export function isThisMac(address) {
  const a = String(address ?? '').replace(/^::ffff:(?=\d+\.)/i, '');
  const family = net.isIP(a);
  return family !== 0 && own.check(a, family === 6 ? 'ipv6' : 'ipv4');
}

// The address of a program on this Mac as it is typed, or null: plain http, by one of the three names
// of this Mac's own address, with no name or password in it.
export function addressHere(text) {
  let u;
  try { u = new URL(String(text)); } catch { return null; }
  return u.protocol === 'http:' && NAMES.includes(u.hostname) && !u.username && !u.password ? u : null;
}

// Posts `body` as JSON: { status, text }. signal: ends it, as when cut0 is stopped.
export function postHere(url, body, { timeoutMs = 60000, signal = null } = {}) {
  const u = addressHere(url);
  if (!u) return Promise.reject(new Error('not an address of this Mac'));
  const stopped = () => Object.assign(new Error('it was stopped'), { name: 'AbortError' });
  if (signal?.aborted) return Promise.reject(stopped());
  const data = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    let timer = null;
    // An agent of its own: the shared one may go through a proxy.
    const req = http.request({
      agent: new http.Agent({ keepAlive: false }), host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || 80, method: 'POST', path: `${u.pathname}${u.search}`,
      headers: { host: u.host, 'content-type': 'application/json', 'content-length': data.length },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400) return end(new Error(`it answered by sending cut0 on to another address (HTTP ${res.statusCode}), which cut0 does not follow`));
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size > ANSWER_MAX) end(new Error('its answer is too long')); else chunks.push(c); });
      res.on('end', () => { clearTimeout(timer); signal?.removeEventListener('abort', gone); resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }); });
      res.on('error', end);
    });
    const end = (e) => { clearTimeout(timer); signal?.removeEventListener('abort', gone); req.destroy(); reject(e); };
    const gone = () => end(stopped());
    signal?.addEventListener('abort', gone, { once: true });
    timer = setTimeout(() => end(new Error('it took too long to answer')), timeoutMs);
    req.on('error', end);
    req.on('socket', (s) => {
      const write = () => { if (isThisMac(s.remoteAddress)) req.end(data); else end(new Error('it is not on this Mac')); };
      if (s.connecting) s.once('connect', write); else write();
    });
  });
}
