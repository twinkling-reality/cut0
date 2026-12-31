// A stand-in for tools/listen/cut0-listen.swift, so the suite needs no tap, no permission and no
// sound: the same subcommands, stdout and stderr, made up from the bundle id it is given.
//   com.test.player  plays: silence to 2 s, a quiet 997 Hz tone (-49 LUFS) to 30 s, then -23 LUFS
//   com.test.silent  plays, but every sample is zero: exit 3 with the permission line
//   com.test.waits   starts, then waits for SIGTERM, then ends as stopped
//   com.test.denied  refuses the tap: exit 2
//   com.test.stalls  plays as com.test.player for half the time, then sends nothing: the rest is silence
//   com.test.browser plays as com.test.player: a browser other than the default
//   com.test.untied  a browser whose helpers cannot be tied to it (isolation "tree")
//   com.test.absent  is not installed
//   anything else    is installed but not running
// `browser` names com.test.player as the default browser. With STUB_OPENED set to a path,
// com.test.player and com.test.browser make sound only once that file exists (the page opened).
// With STUB_SOUND set to a file of raw samples, a capture by --pid gives that sound.
// A capture by --pid streams until stopped (see below); with STUB_TAP_FAILS set it is refused.
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const RATE = 48000;
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const line = (o) => process.stderr.write(`${JSON.stringify(o)}\n`);
const NAMES = { 'com.test.browser': 'Other Browser', 'com.test.untied': 'Untied Browser', 'com.test.stalls': 'Stalling Player', 'com.test.player': 'Test Player', 'com.test.silent': 'Silent Player', 'com.test.waits': 'Waiting Player', 'com.test.denied': 'Denied Player' };

if (args[0] === 'play') {
  // cut0's player: `play --max <s> --proxy 127.0.0.1:<port> -- <url>`, with the proxy's secret
  // as the first line on stdin. Says ready on a page of its own, loads the page on "go" from
  // stdin, and quits when stdin closes, on SIGTERM or after --max. The page plays (t in real time,
  // 120 s long); with "error" in the address the player's own error, with "still" one that never
  // starts, with "pause" one that pauses after 1 s, with "refuse" a redirect to an address that is
  // not public, with "leaves" one that stalls after 1 s and is refused 2.2 s later (a move off the
  // public web that the page shows as a stall first).
  const url = args[args.indexOf('--') + 1];
  if (!/^127\.0\.0\.1:\d+$/.test(opt('--proxy') ?? '')) { line({ event: 'error', error: 'proxy', line: '--proxy is 127.0.0.1:<port>' }); process.exit(2); }
  const refuse = () => { line({ event: 'error', error: 'address', line: 'cut0 opens public web pages only, and 127.0.0.1 is not one.' }); process.exit(0); };
  let t0 = null;
  let secret = null;
  line({ event: 'player', pid: process.pid, line: 'Started cut0\'s player' });
  let buf = '';
  process.stdin.on('data', (c) => {
    buf += c;
    if (secret === null) {
      const i = buf.indexOf('\n');
      if (i < 0) return;
      secret = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (secret.length < 16) { line({ event: 'error', error: 'secret', line: 'cut0\'s player reads its proxy secret as the first line on stdin.' }); process.exit(2); }
      line({ event: 'ready', pid: process.pid });
    }
    if (!buf.includes('go\n') || t0 !== null) return;
    if (url.includes('refuse')) refuse();
    if (url.includes('leaves')) setTimeout(refuse, 3200);
    t0 = Date.now();
  });
  process.stdin.on('end', () => process.exit(0));
  setInterval(() => {
    if (t0 === null) return;
    const err = url.includes('error');
    const still = url.includes('still') || err;
    const t = still ? 0 : (Date.now() - t0) / 1000;
    process.stdout.write(`${JSON.stringify({ event: 'state', title: 'Stub Page', host: new URL(url).hostname, video: true, t: url.includes('pause') || url.includes('leaves') ? Math.min(t, 1) : t, duration: 120, paused: still || (url.includes('pause') && t > 1), ended: false, ad: false, error: err ? 'Video unavailable\n' : null })}\n`);
  }, 100);
  process.on('SIGTERM', () => process.exit(0));
  setTimeout(() => process.exit(0), Number(opt('--max') ?? 120) * 1000);
} else if (args[0] === 'browser') {
  process.stdout.write(`${JSON.stringify({ bundle: 'com.test.player', name: 'Test Browser' })}\n`);
} else if (args[0] === 'version') {
  process.stdout.write(`${JSON.stringify({ version: 'stub', os: '26.0.0', process_taps: true })}\n`);
} else if (args[0] === 'app') {
  const b = args[1];
  const quiet = ['com.test.player', 'com.test.browser'].includes(b) && process.env.STUB_OPENED && !existsSync(process.env.STUB_OPENED);
  process.stdout.write(`${JSON.stringify({ bundle: b, name: NAMES[b] ?? b, installed: b !== 'com.test.absent', running: !!NAMES[b], processes: NAMES[b] ? 1 : 0, playing: !!NAMES[b] && !quiet, helpers: [], isolation: b === 'com.test.untied' ? 'tree' : 'responsible', process_taps: true })}\n`);
} else if (args[0] === 'capture') {
  const bundle = opt('--bundle') ?? 'com.test.player';
  if (opt('--pid') && process.env.STUB_TAP_FAILS) { line({ event: 'error', error: 'tap', line: 'macOS refused to make a process tap (-1).' }); process.exit(2); }
  const seconds = Number(opt('--seconds'));
  const name = NAMES[bundle] ?? bundle;
  if (!NAMES[bundle]) { line({ event: 'error', error: 'not_running', line: `${name} is not running.` }); process.exit(2); }
  if (bundle === 'com.test.denied') { line({ event: 'error', error: 'tap', line: 'macOS refused to make a process tap (-1).' }); process.exit(2); }
  line({ event: 'start', name, seconds, permission_app: 'Terminal', tap_rate: RATE, channels: 2, mute: 'mutedWhenTapped', processes: [{ pid: 1, bundle }], line: `Listening to ${name} for ${seconds} s, muted while tapped` });
  if (bundle === 'com.test.silent') {
    line({ event: 'error', error: 'silent', app: 'Terminal', line: `${name} was playing, but every sample cut0 heard for 3 s was zero. macOS gives silence when System Audio Recording is not allowed: allow it for Terminal.` });
    process.exit(3);
  }
  if (opt('--pid')) {
    // A tap by pid streams until it is stopped, ten times faster than real time; the page of a
    // stub player with "silent" in its address gives zeros.
    let silent = false;
    try { silent = execFileSync('ps', ['-o', 'args=', '-p', opt('--pid')], { encoding: 'utf8' }).includes('silent'); } catch { /* gone */ }
    const own = process.env.STUB_SOUND ? readFileSync(process.env.STUB_SOUND) : null;
    let i0 = 0;
    const chunk = RATE / 2;
    const timer = setInterval(() => {
      const out = new Float32Array(chunk);
      for (let k = 0; k < chunk; k++, i0++) {
        const t = i0 / RATE;
        out[k] = own ? (i0 * 4 + 4 <= own.length ? own.readFloatLE(i0 * 4) : 0) : silent ? 0 : (t < 2 ? 0 : t < 30 ? 0.005 : 0.1) * Math.sin((2 * Math.PI * 997 * i0) / RATE);
      }
      process.stdout.write(Buffer.from(out.buffer));
    }, 50);
    process.on('SIGTERM', () => { clearInterval(timer); line({ event: 'done', how: 'stopped', seconds: i0 / RATE, samples: i0, gaps: 0, heard: true, line: 'Stopped' }); process.exit(0); });
  } else if (bundle === 'com.test.waits') {
    process.on('SIGTERM', () => { line({ event: 'done', how: 'stopped', seconds: 0, samples: 0, gaps: 0, heard: false, line: `Stopped listening to ${name} after 0 s` }); process.exit(0); });
    setInterval(() => {}, 1000);
  } else {
    const n = Math.round(seconds * RATE);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const amp = t < 2 || (bundle === 'com.test.stalls' && t >= seconds / 2) ? 0 : t < 30 ? 0.005 : 0.1;
      out[i] = amp * Math.sin((2 * Math.PI * 997 * i) / RATE);
    }
    process.stdout.write(Buffer.from(out.buffer), () => {
      const padded = bundle === 'com.test.stalls' ? seconds / 2 : 0;
      // With --hold, the stand-in app goes quiet 2 s after the stretch, except com.test.browser,
      // which plays on past any hold.
      const hold = Number(opt('--hold') ?? 0);
      const held = hold > 0 ? (bundle === 'com.test.browser' ? hold : Math.min(2, hold)) : 0;
      if (hold > 0) line({ event: 'measured', seconds, line: `Measured ${seconds} s` });
      line({ event: 'done', how: 'done', seconds, samples: n, gaps: 0, padded_s: padded, heard: true, held_s: held, still_playing: bundle === 'com.test.browser' && hold > 0, line: `Listened to ${name} for ${seconds} s` });
      process.exit(0);
    });
  }
} else {
  line({ event: 'error', error: 'usage', line: 'usage: cut0-listen version | app <bundle id> | capture' });
  process.exit(2);
}
