// Headless Chrome in the tests cannot connect outside this Mac (test/cdp.mjs). Its proxy is a
// listener on 127.0.0.1 that records the host asked for and closes, and no name but localhost
// resolves. This proves it: left idle for 30 s, Chrome asks the proxy for nothing; a page asking
// for an outside address by name and by number, by fetch, image, WebSocket, WebRTC and navigation,
// gets nowhere; pages on 127.0.0.1, localhost and [::1] still load, WebSocket included; and lsof
// finds no socket of that Chrome's processes to anything but 127.0.0.1 or ::1 all the while. The
// outside addresses are 192.0.2.1 (TEST-NET-1, never routed) and a name under .invalid (never
// resolves). Skipped with the other Chrome tests (CUT0_TEST_CHROME=0, or no Chrome).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { launchChrome, CHROME } from './cdp.mjs';

const run = async (cmd, args) => (await promisify(execFile)(cmd, args, { maxBuffer: 1 << 24 })).stdout;

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IP = '192.0.2.1';
const NAME = 'cut0-offline.invalid';
const IDLE_MS = 30000;

// A loopback page that also answers a WebSocket with one text frame, "ok".
function loopbackServer(host) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>loopback page</title><p>loopback page</p>');
  });
  server.on('upgrade', (req, sock) => {
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    sock.on('error', () => {});
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sock.end(Buffer.from([0x81, 0x02, 0x6f, 0x6b]));
  });
  return new Promise((r) => server.listen(0, host, () => r(server)));
}

// Each way a page can reach an address, run in the page: what each attempt ended with.
const ATTEMPTS = (targets) => `(async () => {
  const within = (ms, p) => Promise.race([p, new Promise((r) => setTimeout(() => r('timeout'), ms))]);
  const out = {};
  for (const t of ${JSON.stringify(targets)}) {
    for (const scheme of ['http', 'https']) {
      out['fetch ' + scheme + '://' + t] = await within(8000, fetch(scheme + '://' + t + '/', { mode: 'no-cors', cache: 'no-store' }).then(() => 'loaded', (e) => 'failed: ' + e.name));
      out['image ' + scheme + '://' + t] = await within(8000, new Promise((r) => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('failed'); i.src = scheme + '://' + t + '/x.png'; }));
    }
    for (const scheme of ['ws', 'wss']) {
      out['websocket ' + scheme + '://' + t] = await within(8000, new Promise((r) => { const w = new WebSocket(scheme + '://' + t + '/'); w.onopen = () => { w.close(); r('open'); }; w.onerror = () => r('failed'); }));
    }
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:' + t + ':3478' }, { urls: ['turn:' + t + ':3478?transport=udp', 'turn:' + t + ':3478?transport=tcp'], username: 'u', credential: 'c' }] });
    const candidates = [];
    pc.onicecandidate = (e) => { if (e.candidate && e.candidate.candidate) candidates.push(e.candidate.type + ' ' + e.candidate.protocol); };
    pc.createDataChannel('x');
    await pc.setLocalDescription(await pc.createOffer());
    await within(8000, new Promise((r) => { pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') r(); }; }));
    out['webrtc ' + t] = candidates;
    pc.close();
  }
  return out;
})()`;

test('Chrome in the tests cannot connect outside this Mac', { skip, timeout: 180000 }, async (t) => {
  const v4 = await loopbackServer('127.0.0.1');
  const v6 = await loopbackServer('::1');
  const chrome = await launchChrome();
  t.diagnostic(chrome.version.Browser);
  // Every internet socket of Chrome and its helper processes, looked at with lsof every 250 ms for
  // the whole test: an end that is not 127.0.0.1 or ::1 is a socket outside, except a UDP socket
  // bound to no address and connected to none (WebRTC opens two per peer connection), and never
  // one on 5353, the mDNS port, which would multicast on the local network.
  const sockets = { polls: 0, outside: [], unconnected: new Set() };
  let watching = true;
  (async () => {
    while (watching) {
      const ps = (await run('ps', ['-axo', 'pid=,ppid='])).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
      const tree = new Set([chrome.pid]);
      for (let grew = true; grew;) { grew = false; for (const [p, pp] of ps) if (tree.has(pp) && !tree.has(p)) { tree.add(p); grew = true; } }
      const listing = await run('lsof', ['-nP', '-a', '-p', [...tree].join(','), '-i']).catch((e) => e.stdout ?? '');
      if (!watching) break;
      sockets.polls++;
      for (const line of listing.split('\n').slice(1)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 9) continue;
        const name = cols.slice(8).join(' ').replace(/ \(.*\)$/, '');
        const ends = name.split('->');
        if (ends.every((e) => /^(127\.0\.0\.1|\[::1\]):\d+$/.test(e))) continue;
        if (cols[7] === 'UDP' && ends.length === 1 && /^\*:\d+$/.test(name) && name !== '*:5353') sockets.unconnected.add(name);
        else if (!sockets.outside.includes(`${cols[7]} ${name}`)) sockets.outside.push(`${cols[7]} ${name}`);
      }
      await sleep(250);
    }
  })().catch((e) => { sockets.outside.push(`the watch stopped: ${e.message}`); });
  try {
    const tab = await chrome.tab();

    await t.test('pages on 127.0.0.1, localhost and [::1] load, and their WebSocket opens', async () => {
      for (const origin of [`http://127.0.0.1:${v4.address().port}`, `http://localhost:${v4.address().port}`, `http://[::1]:${v6.address().port}`]) {
        await tab.navigate(`${origin}/`);
        assert.equal(await tab.evaluate('document.title'), 'loopback page', origin);
        const said = await tab.evaluate(`new Promise((r) => { const w = new WebSocket(location.origin.replace('http', 'ws') + '/'); w.onmessage = (e) => r(e.data); w.onerror = () => r('failed'); })`);
        assert.equal(said, 'ok', `${origin} WebSocket`);
      }
    });

    await t.test('left idle for 30 s, Chrome tries no outside connection of its own', async () => {
      await sleep(IDLE_MS);
      assert.deepEqual(chrome.outside, []);
    });

    await t.test('an outside address by name and by number fails by fetch, image, WebSocket, WebRTC and navigation', async (st) => {
      await tab.navigate(`http://127.0.0.1:${v4.address().port}/`);
      const got = await tab.evaluate(ATTEMPTS([IP, NAME]));
      st.diagnostic(JSON.stringify(got));
      assert.equal(Object.keys(got).length, 14);
      for (const [way, result] of Object.entries(got)) {
        if (way.startsWith('webrtc')) {
          // No candidate at all: WebRTC sends no UDP and only goes through the proxy, which
          // refuses it.
          assert.deepEqual(result, [], way);
        } else assert.match(result, /^failed/, way);
      }
      for (const url of [`http://${IP}/`, `https://${IP}/`, `http://${NAME}/`, `https://${NAME}/`]) {
        const nav = await tab.send('Page.navigate', { url });
        assert.ok(nav.errorText, `${url}: ${JSON.stringify(nav)}`);
        st.diagnostic(`${url}: ${nav.errorText}`);
      }
      st.diagnostic(`the proxy saw ${chrome.outside.length} requests: ${chrome.outside.map((a) => `${a.method} ${a.host}`).join(', ')}`);
      // Every one of them reached the recording proxy, and nothing else did.
      const hosts = new Set(chrome.outside.map((a) => a.host.replace(/:\d+$/, '')));
      assert.deepEqual([...hosts].sort(), [IP, NAME].sort());
    });

    await t.test('no process of this Chrome had a socket to anything but 127.0.0.1 or ::1', () => {
      watching = false;
      t.diagnostic(`${sockets.polls} looks at the sockets; unconnected UDP sockets (WebRTC's): ${sockets.unconnected.size}`);
      assert.ok(sockets.polls >= 20, `only ${sockets.polls} looks`);
      assert.deepEqual(sockets.outside, []);
    });
  } finally {
    watching = false;
    await chrome.close();
    v4.close();
    v6.close();
  }
});
