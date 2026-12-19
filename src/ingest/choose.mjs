// Choosing a folder in the Mac's own window, for the board in a browser. A page is never told where a
// folder is, so cut0 opens the window (macOS's own `choose folder`, through osascript) and gives the
// page the path of the folder chosen. In the Mac app the app's own window does this (board/choose-folder.js).
//
// It is the owner's alone: the route is under /api/owner (daemon.mjs), which takes the board page with
// the owner's session and no agent's key. It writes nothing and adds nothing: the folder is added by the
// owner's act after it (ingest/owner.mjs), which looks at it again.
//
// What runs is fixed below, as a list of arguments and never through a shell. A request names one of the
// windows; none of its words are in what runs. One window is open at a time: another press closes the one
// before it, which then counts as cancelled, so a window lost behind others comes back with the same key.
// It goes away with the page that asked for it, and when cut0 stops.
import { Refusal, unknownFields } from '../refusal.mjs';
import { runProgram } from '../doctor-probes.mjs';
import { trialOf } from '../agent-program.mjs';

const OSASCRIPT = '/usr/bin/osascript';
// In front of the browser where macOS lets it; where it does not, the window opens all the same.
const FRONT = ['-e', 'try', '-e', 'tell current application to activate', '-e', 'end try'];
const choose = (prompt) => Object.freeze([...FRONT, '-e', `POSIX path of (choose folder with prompt "${prompt}")`]);
export const WINDOWS = Object.freeze({
  footage: choose('Choose the folder your footage is in. cut0 reads it and leaves it where it is.'),
  versions: choose('Choose the folder the versions are saved in. cut0 reads it and never writes there.'),
});
// What osascript says when the person cancels.
const CANCELLED = /\(-128\)\s*$/;
// A window nobody answers is closed after this, as if cancelled.
const OPEN_MS = 60 * 60 * 1000;
// A browser gives up on an answer that says nothing for about a minute: a space is sent until it comes.
const BEAT_MS = 15000;

// Whether something of the Mac's own may open on its screen: it is a person's own cut0 (`cut0 serve`, usual)
// on a Mac and no trial. CUT0_CHOOSER=0 is for a Mac whose screen is not the one the board is read on.
export const ownScreen = ({ usual = false, dataDir = null, env = process.env, platform = process.platform } = {}) => usual && platform === 'darwin' && env.CUT0_CHOOSER !== '0' && !trialOf({ dataDir, env });
// The program that opens the window, or null where none may, and the path is typed: whoever starts a daemon
// names one, or it opens on the owner's own screen.
export const chooserProgram = ({ named = null, ...at } = {}) => (named ? [...named] : ownScreen(at) ? [OSASCRIPT] : null);

// The path it printed, without the line's end and the slash macOS puts after a folder; null for anything else.
function pathIn(out) {
  const p = String(out ?? '').replace(/\n$/, '').replace(/(?<=.)\/$/, '');
  return p.startsWith('/') ? p : null;
}

export function createChooser({ program = null, log = () => {}, openMs = OPEN_MS, beatMs = BEAT_MS } = {}) {
  let open = null;
  async function ask(what, me, before) {
    before?.close();
    await before?.answer;
    if (me.shut.signal.aborted) return { folder: null };
    const r = await runProgram(program[0], [...program.slice(1), ...WINDOWS[what]], { timeoutMs: openMs, signal: me.shut.signal });
    if (r.timedOut || (r.code && CANCELLED.test(r.stderr))) return { folder: null };
    const folder = r.code === 0 ? pathIn(r.stdout) : null;
    if (folder) return { folder };
    log(`no window to choose a folder in could be opened (${r.missing ? 'no osascript' : /\((-?\d+)\)\s*$/.exec(r.stderr ?? '')?.[1] ?? `code ${r.code}`})`);
    return { none: true };
  }
  return {
    // Answers { folder }, { folder: null } when none was chosen, or { none: true } where no window can open.
    async serve(res, body) {
      const bad = unknownFields(body ?? {}, ['what'], { what: 'choosing a folder' });
      if (bad.length) throw new Refusal(bad);
      const what = body?.what ?? 'footage';
      if (!Object.hasOwn(WINDOWS, what)) throw new Refusal({ field: 'what', fix: `what is one of: ${Object.keys(WINDOWS).join(', ')}.` });
      const me = { shut: new AbortController() };
      me.close = () => me.shut.abort();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      const beat = setInterval(() => res.write(' '), beatMs);
      res.on('close', () => { clearInterval(beat); me.close(); });
      try {
        me.answer = program ? ask(what, me, open) : Promise.resolve({ none: true });
        open = me;
        const answer = await me.answer;
        res.end(JSON.stringify(answer));
      } finally {
        clearInterval(beat);
        if (open === me) open = null;
      }
    },
    async stop() { open?.close(); await open?.answer; },
  };
}
