// A free port for a test, from a range other tests and macOS do not pick from, so that it is still
// free after the test's own cut0 stopped. Never the usual port, where a person's own cut0 answers.
import net from 'node:net';

const given = new Set();
export async function freePort() {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 25000);
    if (given.has(port)) continue;
    given.add(port);
    if (await new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true))); })) return port;
  }
}
