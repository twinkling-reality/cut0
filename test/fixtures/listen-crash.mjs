// A stand-in daemon for the real-tap tests that end it: listens to a local page in cut0's Chrome
// (engine "chrome") or cut0's player (engine "player") with the real capture tool, prints the
// start event, and waits. Like the daemon, it ends its listen and exits on SIGINT, SIGTERM and
// SIGHUP (Ctrl-C, a stop, the terminal closing); SIGKILL ends it at once.
import { listen } from '../../src/listen.mjs';

const [bin, url, testHost, engine = 'chrome'] = process.argv.slice(2);
const c = listen({
  capture: [bin], source: { url }, seconds: 60, testHost,
  ...(engine === 'player' ? { chrome: '/nonexistent/Google Chrome', soundWaitMs: 20000 } : { soundWaitMs: 1 }),
  onEvent: (e) => { if (e.event === 'start') process.stdout.write(`${JSON.stringify(e)}\n`); },
});
const quit = async () => { c.stop(); await c.done.catch(() => {}); process.exit(0); };
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, quit);
setInterval(() => {}, 1000);
