// What cut0 answers while a start reads all of a long log (store-parts.mjs): to everything the same one
// line, that it is still starting and how far it is, and nothing of what it holds. The board's address
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fork } from 'node:child_process';
import { startingSays } from './start-progress.mjs';

const LOOK = { '/board.css': 'text/css; charset=utf-8', '/chapters.css': 'text/css; charset=utf-8', '/fonts/InterVariable.woff2': 'font/woff2' };
const AGAIN_S = 2;

export function startingAnswer({ at, files, headers, port }) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  return (req, res) => {
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    // Said as by the daemon that is up, so that whoever looks for cut0 here knows it (doctor-probes.mjs).
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store', ...(status === 503 ? { 'retry-after': String(AGAIN_S), 'www-authenticate': 'Bearer realm="cut0"' } : {}) }); res.end(req.method === 'HEAD' ? undefined : body); };
    req.resume();
    if (!hosts.has(String(req.headers.host || ''))) return send(403, 'application/json; charset=utf-8', JSON.stringify({ error: 'wrong host', line: `This server answers only on http://localhost:${port}.` }));
    const p = URL.parse(req.url, `http://localhost:${port}`)?.pathname ?? '/';
    const read = ['GET', 'HEAD'].includes(req.method);
    if (read && Object.hasOwn(LOOK, p)) {
      try { return send(200, LOOK[p], fs.readFileSync(path.join(files, p))); } catch { /* the line alone */ }
    }
    const line = startingSays(at());
    if (!read || p !== '/') return send(503, 'application/json; charset=utf-8', JSON.stringify({ error: 'starting', line }));
    return send(503, 'text/html; charset=utf-8', `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${AGAIN_S}">
<title>cut0</title>
<link rel="stylesheet" href="/board.css">
<link rel="stylesheet" href="/chapters.css">
<main id="board" class="canvas"><p class="only">${line}</p></main>
</html>
`);
  };
}

// The same from a process of its own (starting-front.mjs), so that it is said while this one is busy.
// Meanwhile only that one has the port: a question this one took would wait until it has the time.
// has the servers listening here again, end() is for a start that came to nothing.
const WAIT_MS = 3000;
const TELL_MS = 250;
const LAST_MS = 250;
export async function startingApart(servers, page) {
  const child = fork(new URL('./starting-front.mjs', import.meta.url), [String(process.pid)], { cwd: '/', execArgv: [], env: {}, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const gone = new Promise((resolve) => { child.on('exit', resolve); child.on('error', resolve); });
  // Whether that many messages came before it was gone and before WAIT_MS were over.
  const hears = (count, take = () => {}) => new Promise((resolve) => {
    let n = 0;
    const heard = (m, door) => { take(m, door); if (++n === count) done(true); };
    const done = (all) => { clearTimeout(late); child.off('message', heard); resolve(all); };
    const late = setTimeout(done, WAIT_MS, false);
    child.on('message', heard);
    gone.then(() => done(false));
  });
  const ends = async () => {
    const late = setTimeout(() => child.kill('SIGKILL'), WAIT_MS);
    if (child.connected) child.disconnect();
    await gone;
    clearTimeout(late);
  };
  // It is given the port once it is awake, so that a cut0 that dies before that leaves nobody with it.
  const awake = await hears(1);
  const opens = hears(servers.length);
  if (awake) for (const s of servers) child.send({ page }, s, () => {});
  if (!awake || !(await opens)) { child.kill('SIGKILL'); await ends(); return null; }
  const places = servers.map((s) => s.address());
  // Whoever this one took until now is answered by it, and not cut off as a close of http's own would.
  let late = null;
  await Promise.race([Promise.all(servers.map((s) => new Promise((resolve) => net.Server.prototype.close.call(s, resolve)))), new Promise((resolve) => { late = setTimeout(resolve, LAST_MS); })]);
  clearTimeout(late);
  let told = -Infinity;
  return {
    at(now) {
      const t = performance.now();
      if (t - told < TELL_MS || !child.connected) return;
      told = t;
      child.send({ at: now }, () => {});
    },
    async back() {
      const doors = [];
      // From the moment it is back here somebody may come in by it.
      const given = hears(servers.length, (m, door) => { if (door) (doors[m.back] = door).on('connection', (sock) => servers[m.back].emit('connection', sock)); });
      if (child.connected) child.send({ back: true }, () => {});
      const all = await given;
      if (!all) child.kill('SIGKILL');
      if (!all) await gone;
      await Promise.all(servers.map((s, i) => new Promise((resolve, reject) => {
        s.once('error', reject);
        const on = () => { s.off('error', reject); resolve(); };
        if (doors[i]) s.listen(doors[i], on); else s.listen(places[i].port, places[i].address, on);
      })));
      await ends();
    },
    end: ends,
  };
}
