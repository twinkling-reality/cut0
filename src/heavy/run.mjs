// cut0 run <command>: a heavy command of an agent or a person, inside the limits of this Mac.
//
// The command is started here, in the shell it was typed in, with that shell's rights, its input and
// its output. cut0 starts nothing for it and is asked nothing: this only waits for a place in the gate
// all heavy work on this Mac goes through (gate.mjs), adds up what the command and all it starts take,
// stops all of it over a limit, and gives back the command's own exit code. It works by files, so it
// does the same when no cut0 runs. A place is taken once: a command inside `cut0 run` that says `cut0
// run` again is part of the first.
//
// Exit codes: the command's own, or 128 and the number of the signal that ended it; 137 when it was
// stopped for memory or for how many programs it started, 124 when it was stopped for time, 126 and 127
// when it cannot be started or is not there.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGate } from './gate.mjs';
import { createPlaces } from './places.mjs';
import { gateFolder, limitsFor, readFirst, readLimits, thisMac } from './limits.mjs';
import { SET_IN, adopt } from './job.mjs';

// The place a command runs in, for the commands inside it.
const INSIDE = 'CUT0_RUN';
const CODE = { memory: 137, processes: 137, mac: 137, time: 124 };
// Looked at more often than cut0's own jobs, whose programs are known: anything may run here.
const LOOK_MS = 100;
// A wait shorter than this is not worth a line.
const WAIT_SAID_MS = 2000;
// How long a command that was told to end has for it.
const TOLD_MS = 5000;

// Whose command it is, so that the chats take turns: the chat its program says it runs in, else the window of the terminal, else the
// folder. Only a short sum of it is written down.
export const chatIn = (env, cwd) => `chat-${crypto.createHash('sha256').update(env.CLAUDE_CODE_SESSION_ID || env.CODEX_THREAD_ID || env.TERM_SESSION_ID || cwd).digest('hex').slice(0, 12)}`;
// The film it is for, where that has the first place: it runs in one of the folders of it.
export function filmIn(first, cwd) {
  let here = cwd; try { here = fs.realpathSync.native(cwd); } catch { /* as given */ }
  return first?.folders.some((f) => here === f || here.startsWith(f + path.sep)) ? first.film : null;
}

const minutes = (ms) => { const s = Math.round(ms / 1000); return s < 90 ? `${s} s` : `${Math.round(s / 60)} minutes`; };

// Resolves to the exit code. stdio, env and limits are for tests; everything else is as typed.
export async function runCommand(command, {
  keyDir = null, dir = gateFolder(keyDir), say = (line) => process.stderr.write(`cut0 run: ${line}\n`), env = process.env, stdio = 'inherit', cwd,
  mac = thisMac(), limits = null, gateOptions = {}, onSignal = null,
} = {}) {
  // Away from a terminal it leads a process group of its own, so that what it starts is known by that
  // too. In a terminal it stays in the group the terminal's keys reach.
  const apart = !process.stdin.isTTY;
  const start = (extra = {}, detached = false) => spawn(command[0], command.slice(1), { stdio, cwd, detached, env: { ...env, ...extra } });
  // Ends as the command does. Its own signals reach it from the terminal; one sent to this alone is handed on.
  const follow = (child) => new Promise((resolve) => {
    child.on('error', (e) => {
      say(`${command[0]}: ${e.code === 'ENOENT' ? 'no such command' : e.code === 'EACCES' ? 'this file may not be run' : e.message}`);
      resolve(e.code === 'ENOENT' ? 127 : 126);
    });
    child.on('exit', (code, signal) => resolve(code ?? 128 + (os.constants.signals[signal] ?? 0)));
  });
  // Ctrl-C in a terminal reaches the command by itself. One that is paused hears it only once it goes on.
  const hand = (child) => (s) => { if (s !== 'SIGINT' || apart) child.kill(s); child.kill('SIGCONT'); };
  let told = null;
  let onTold = () => {};
  const signals = ['SIGTERM', 'SIGHUP', 'SIGINT'];
  const hear = (s) => { told ??= s; onTold(s); };
  const hears = signals.map((s) => [s, () => hear(s)]);
  for (const [s, f] of hears) process.on(s, f);
  onSignal?.(hear);
  const quiet = () => { for (const [s, f] of hears) process.off(s, f); };

  // Inside another `cut0 run`, whose place is still there: it is watched as part of that one.
  const inside = env[INSIDE];
  if (inside && createPlaces({ dir }).has(inside)) {
    const child = start();
    onTold = hand(child);
    try { return await follow(child); } finally { quiet(); }
  }

  const hold = limits ?? (() => limitsFor(mac, readLimits(dir, mac)));
  const at = path.resolve(cwd ?? process.cwd());
  const gate = createGate({ dir, limits: hold, who: chatIn(env, at), first: () => readFirst(dir)?.film ?? null, lookMs: LOOK_MS, log: () => {}, ...gateOptions });
  const asked = new AbortController();
  onTold = () => asked.abort();
  const t0 = Date.now();
  let why = null;
  let late = null;
  const waitLine = () => {
    late = null;
    say(why === 'own' ? 'this chat has all places but one, which stays free for the others: the command waits until one of its own ends' : why === 'memory' ? 'this Mac is short of memory: the command waits until there is more free' : `${hold().jobs_at_once === 1 ? 'another heavy job runs' : `${hold().jobs_at_once} heavy jobs run`} on this Mac: the command waits for its turn`);
  };
  let turn;
  try {
    turn = await gate.ask({
      kind: 'cut0 run', film: filmIn(readFirst(dir), at), signal: asked.signal,
      onWait: (reason) => { why = reason; late ??= setTimeout(waitLine, WAIT_SAID_MS); },
    });
  } catch (e) {
    quiet();
    gate.close();
    if (e?.name === 'AbortError') return 128 + os.constants.signals[told];
    throw e;
  } finally { clearTimeout(late); }
  if (Date.now() - t0 > WAIT_SAID_MS) say(`waited ${minutes(Date.now() - t0)}`);
  if (gate.places.broken()) say(`the folder of the limits cannot be written (${gate.places.broken().code}): the command runs inside its own limits, and does not wait for others`);

  let code = 0;
  try {
    await turn.run(async () => {
      const job = gate.running()[0];
      // Looked at from its first moment: a command that starts itself has hundreds of programs in a blink.
      await gate.ready();
      if (told) { code = 128 + os.constants.signals[told]; return; }
      const child = start(turn.name ? { [INSIDE]: turn.name } : {}, apart);
      // Told to end, all of it ends: one that will not is stopped after a moment.
      onTold = (s) => { hand(child)(s); setTimeout(() => gate.rest(job), TOLD_MS).unref(); };
      adopt(child, job, { group: apart });
      code = await follow(child);
      // What it left running goes with it: nobody watches it any more, and its place is given on.
      if (!job.over) {
        const { found, left } = await gate.rest(job);
        if (found) say(`${found === 1 ? 'a program it left running was stopped' : `${found} programs it left running were stopped`}${left ? ` (${left} would not end)` : ''}`);
      }
    });
  } catch (e) {
    if (!e?.over) throw e;
    say(`Stopped: ${e.message}. ${SET_IN[e.over.why] ? 'Make it smaller, or ask the owner to change it in Settings, This Mac.' : e.over.why === 'mac' ? 'Run it again when less is going on, or make it smaller.' : 'Look at what starts them: a command that starts itself never ends.'}`);
    code = CODE[e.over.why] ?? 137;
  } finally {
    quiet();
    turn.release();
    gate.close();
  }
  return code;
}
