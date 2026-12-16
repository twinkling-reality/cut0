// For the real-tap tests: loggers for every packet on loopback, one page that tries every network
// API a page has from every kind of context, and what an engine's processes send, read from
// macOS's own per-socket counts (nettop). Everything here is aimed at 127.0.0.1 and ::1 alone.
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import { spawnSync } from 'node:child_process';

// A UDP and a TCP logger on 127.0.0.1 and on ::1: every packet or connection that reaches one.
export async function loggers() {
  const hits = [];
  const socks = [];
  const ports = {};
  for (const [type, host, key] of [['udp4', '127.0.0.1', 'udp4'], ['udp6', '::1', 'udp6']]) {
    const s = dgram.createSocket({ type, ipv6Only: type === 'udp6' });
    s.on('message', (m, r) => hits.push(`udp ${host} from ${r.address}:${r.port}, ${m.length} bytes`));
    await new Promise((r) => s.bind(0, host, r));
    ports[key] = s.address().port;
    socks.push(() => s.close());
  }
  for (const [host, key] of [['127.0.0.1', 'tcp4'], ['::1', 'tcp6']]) {
    const s = net.createServer((c) => { hits.push(`tcp ${host} from ${c.remoteAddress}`); c.destroy(); });
    await new Promise((r) => s.listen(0, host, r));
    ports[key] = s.address().port;
    socks.push(() => s.close());
  }
  return { hits, ports, close: () => socks.forEach((f) => f()) };
}

// Everything one context tries: fetch, XHR, WebSocket, WebTransport, EventSource, a beacon and an
// image to every loopback form at every logger, and WebRTC with STUN and TURN servers and a remote
// peer on loopback.
const tryAll = (P) => `
const P = ${JSON.stringify(P)};
const go = (f) => { try { const p = f(); if (p && p.catch) p.catch(() => {}); } catch (e) {} };
const urls = [];
for (const h of ['127.0.0.1', '[::1]', 'localhost', '0.0.0.0', '[::]']) for (const p of [P.tcp4, P.tcp6, P.udp4, P.udp6]) urls.push('http://' + h + ':' + p + '/x', 'https://' + h + ':' + p + '/x');
for (const u of urls) {
  go(() => fetch(u, { mode: 'no-cors' }));
  go(() => { const x = new XMLHttpRequest(); x.open('GET', u); x.send(); });
  go(() => { const w = new WebSocket(u.replace(/^http/, 'ws')); w.onerror = () => {}; });
  if (typeof WebTransport !== 'undefined') go(() => { const w = new WebTransport(u.replace(/^http:/, 'https:')); w.ready.catch(() => {}); w.closed.catch(() => {}); });
  if (typeof EventSource !== 'undefined') go(() => new EventSource(u));
  if (typeof navigator !== 'undefined' && navigator.sendBeacon) go(() => navigator.sendBeacon(u, 'x'));
  if (typeof Image !== 'undefined') go(() => { new Image().src = u; });
}
if (typeof RTCPeerConnection !== 'undefined') {
  for (const h of ['127.0.0.1', '[::1]', 'localhost']) for (const p of [P.udp4, P.udp6, P.tcp4, P.tcp6]) {
    go(async () => {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:' + h + ':' + p, 'turn:' + h + ':' + p + '?transport=udp', 'turn:' + h + ':' + p + '?transport=tcp'], username: 'u', credential: 'c' }] });
      pc.createDataChannel('d');
      await pc.setLocalDescription(await pc.createOffer());
      const sdp = ['v=0', 'o=- 1 1 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application ' + P.udp4 + ' UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 127.0.0.1',
        'a=ice-ufrag:abcd', 'a=ice-pwd:abcdefghijklmnopqrstuvwx', 'a=fingerprint:sha-256 ' + Array(32).fill('AA').join(':'), 'a=setup:active', 'a=mid:0', 'a=sctp-port:5000',
        'a=candidate:1 1 udp 2122260223 127.0.0.1 ' + P.udp4 + ' typ host', 'a=candidate:2 1 udp 2122260222 ::1 ' + P.udp6 + ' typ host',
        'a=candidate:3 1 tcp 2122260221 127.0.0.1 ' + P.tcp4 + ' typ host tcptype passive', ''].join('\\r\\n');
      await pc.setRemoteDescription({ type: 'answer', sdp });
    });
  }
}
`;

// The attack page, from the main frame, a blank frame, a srcdoc frame, two sandboxed frames, a
// worker, a shared worker and a service worker. reqs lists what reached the page's own server.
export async function attackServer(P) {
  const body = tryAll(P);
  const pages = {
    '/': `<!doctype html><title>attack</title><body><script>${body}
      const blank = document.createElement('iframe'); document.body.appendChild(blank); blank.contentWindow.eval(${JSON.stringify(body)});
      const src = document.createElement('iframe'); src.srcdoc = '<script>' + ${JSON.stringify(body)} + '<\\/script>'; document.body.appendChild(src);
      const sand = document.createElement('iframe'); sand.sandbox = 'allow-scripts'; sand.src = '/frame'; document.body.appendChild(sand);
      const sand2 = document.createElement('iframe'); sand2.sandbox = 'allow-scripts'; sand2.srcdoc = '<script>' + ${JSON.stringify(body)} + '<\\/script>'; document.body.appendChild(sand2);
      go(() => new Worker('/worker.js'));
      go(() => new SharedWorker('/shared.js'));
      go(() => navigator.serviceWorker.register('/sw.js'));
      </script>`,
    '/frame': `<!doctype html><script>${body}</script>`,
    '/worker.js': body,
    '/shared.js': body,
    '/sw.js': body,
  };
  const reqs = [];
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    reqs.push(p);
    if (pages[p] === undefined) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' }).end(pages[p]);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const host = `127.0.0.1:${server.address().port}`;
  return { host, url: `http://${host}/`, reqs, close: () => server.close() };
}

// What these processes send, from macOS's per-socket counts: UDP bytes out in all, and the far
// end of every TCP connection. Sampled while the page runs; the loggers catch what is too short.
export function netUse(pids, into = { udpOut: 0, udpSockets: 0, tcp: new Set() }) {
  const p = pids.filter(Boolean).flatMap((x) => ['-p', String(x)]);
  if (!p.length) return into;
  const rows = (mode) => (spawnSync('/usr/bin/nettop', ['-n', '-x', '-m', mode, '-L', '1', ...p]).stdout?.toString() ?? '').split('\n').slice(1).filter(Boolean).map((l) => l.split(','));
  for (const f of rows('udp')) {
    if (!/^udp/.test(f[1] ?? '')) continue;
    into.udpSockets++;
    into.udpOut = Math.max(into.udpOut, 0) + Number(f[5] || 0);
  }
  for (const f of rows('tcp')) {
    const m = /^tcp\d (.*)<->(.*)$/.exec(f[1] ?? '');
    if (m && m[2] !== '*:*' && m[2] !== '*.*') into.tcp.add(m[2]);
  }
  return into;
}
