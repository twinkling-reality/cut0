// `cut0 serve`, around the daemon's own start: what stands in the way is said in one plain line, and
// a stop that was asked for ends it with exit code 0.
//
// Under launchd (the agent file sets SERVICE_ENV, in cli-said.mjs) nobody reads a terminal, and
// launchd starts again whatever ends with another code than 0 (launchd.plist(5), KeepAlive with
// SuccessfulExit false). So there a start that cannot work is said once in the log and ends with 0,
// which launchd leaves alone; one that may only have to wait (the port, a disk that is away) is tried
// again here for WAIT_MS first, and one whose disk is full until there is room on it; and a crash ends as
// a crash does, so launchd starts cut0 again. folder-lock.mjs counts those.
import { logText } from './log-text.mjs';
import { beforeStart, whyNotStarted, NOT_STARTED, WAITING } from './cli-said.mjs';
import { folderHolder, inUseLine, letGoAll, soonOver } from './folder-lock.mjs';
import { diskFull, noRoomAt, unopened } from './sqlite-safe.mjs';
import { busyOnSignal } from './daemon/profile.mjs';

export const WAIT_MS = 10 * 60 * 1000;
const WAITS = [1000, 2000, 5000, 10000, 20000, 30000];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = (line) => `${new Date().toISOString()} ${logText(line)}`;
// SQLite's own numbers: busy, locked, and a disk that is full or gave an error for now.
const PASSES = new Set([5, 6, 10, 13]);

// Why a service's start did not work: { why, trace, wait, room }. wait is whether it may work in a while;
// room, that it does once there is room on the disk again.
async function reason(e, at) {
  const said = await whyNotStarted(e, at);
  const room = diskFull(e) || (unopened(e) && noRoomAt(at.data, at.free));
  return {
    room,
    why: (said ?? String(e?.message ?? e).split('\n')[0]).replace(/^cut0 (will|did) not start[.:] /, ''),
    trace: said ? null : e?.stack ?? null,
    wait: room || e?.passing === true || soonOver(e?.who) || ['EADDRINUSE', 'EMFILE', 'ENFILE'].includes(e?.code) || (e?.code === 'ERR_SQLITE_ERROR' && PASSES.has(e.errcode & 0xff)),
  };
}

// start() starts the daemon. at: port, data (the folder), named (the paths the person gave), check()
// (the doctor's list of what stops a start). asked is the data folder when the person named one.
// Resolves to the exit code when it did not start, and to null once it runs.
export async function runServe({ start, at, asked = null, probe, service = false, terminal = process.stdout.isTTY === true, waitMs = WAIT_MS, waits = WAITS, out = console.log, err = console.error, exit = (code) => process.exit(code) }) {
  let d = null;
  let ending = false;
  // Ctrl-C, a stop, or the terminal closing: listens end first, page before tap.
  const quit = async () => {
    if (ending) return;
    ending = true;
    try { if (d) await d.stop(); else letGoAll(); out(stamp('cut0 stopped.')); } catch (e) { err(stamp(`cut0 stopped, with an error on the way: ${e?.stack ?? e}`)); }
    exit(0);
  };
  const listen = () => { for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, quit); busyOnSignal({ dataDir: at.data, log: (l) => out(stamp(l)) }); };
  if (!service) {
    const stop = await beforeStart({ port: at.port, dataDir: at.data, probe, data: asked });
    if (stop) { err(stop); return 2; }
    try { d = await start(); } catch (e) {
      const why = await whyNotStarted(e, at);
      if (!why) throw e;
      err(why);
      return 2;
    }
    listen();
    // The link signs in as the owner: it is for the person at a terminal, never for a file or a pipe.
    if (terminal) for (const l of ['Open the board in your browser with this link, which works once:', `  ${d.bootstrap}`]) out(l);
    return null;
  }
  // A stop before the start is through is a stop too, not a crash.
  listen();
  const until = Date.now() + waitMs;
  let told = null;
  for (let n = 0; !ending; n++) {
    let r = null;
    const other = await folderHolder(at.data).catch(() => null);
    if (other) r = { why: inUseLine({ ...other, dir: at.data }), wait: soonOver(other) };
    else {
      const on = (await probe(at.port)).state;
      if (on !== 'free') r = { why: `port ${at.port} is taken by ${on === 'cut0' ? 'a cut0 with another data folder' : 'another program'}.`, wait: true };
      else try { d = await start(); } catch (e) { r = await reason(e, at); }
    }
    if (!r) { if (ending) await d.stop(); return null; }
    if (ending) return null;
    const pause = waits[Math.min(n, waits.length - 1)];
    if (!r.wait || (!r.room && Date.now() + pause > until)) {
      out(stamp(`${NOT_STARTED}${r.why}`));
      if (r.trace) err(r.trace);
      return 0;
    }
    if (r.why !== told) out(stamp(`${WAITING}${r.why} It tries again ${r.room ? 'until there is room' : `for up to ${Math.max(1, Math.round((until - Date.now()) / 60000))} minutes`}.`));
    told = r.why;
    await sleep(pause);
  }
  return null;
}
