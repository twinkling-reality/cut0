#!/usr/bin/env node
// cut0 on the command line: start the daemon, or call it as a lane. The lane's token comes from
// CUT0_LANE_TOKEN (or --token); the lead's token is in the data folder's lead.token.
// Exit codes: 0 done, 2 refused (the reply says what to fix), 1 could not reach the daemon or failed.
// doctor: 0 when nothing stops cut0 from starting, 1 when something does.
// What a person caused or can fix is one plain line with the step that fixes it (src/cli-said.mjs); a
// fault in cut0 keeps its trace.
// Only Node's own modules, the two files that say what is wrong and the one that says where the data is
// are imported up here: the engine is loaded by the command that needs it, so doctor still runs, and
// says so, on a Node too old for it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandOf, COMMANDS, optionsLine, parse } from '../src/cli-options.mjs';
import { Said, nodeLine, unknownCommand, plainError, lastPort, startStep, noAnswer, notSent, keyLine, holderOf, notThere, SERVICE_ENV, NOT_STARTED } from '../src/cli-said.mjs';
import { appOf, usualData } from '../src/usual-data.mjs';

// A command an agent runs from inside the Mac app finds the programs the app brought, as its cut0 does.
if (appOf()) process.env.PATH = [path.join(appOf(), 'Contents', 'Resources', 'tools'), process.env.PATH].filter(Boolean).join(path.delimiter);

const USAGE = `usage: cut0 <command> [options]

  New here: cut0 doctor says what this Mac needs, cut0 demo opens an example film, and
  docs/getting-started.md goes from your own footage to a film.
  A value follows its option, or an =: --data <dir> is --data=<dir>. cut0 <command> --help says how one works.

  serve      [--port 4756] [--data <dir>] [--keys <dir>] [--footage <dir>]... [--notes <dir>]...
             [--board <dir>] [--cache <dir>] [--load-limit <cores>] [--accept-log] [--new] [--verify-full] [--backups <dir>] [--qos tier|background|utility|off] [--remux-hevc]
             [--claude-projects <dir>]      (where Claude Code keeps session transcripts; ~/.claude/projects by default)
             [--claude-skip <dir>]          (a working folder whose Claude Code sessions are never read; the data folder never is)
             [--claude-config <dir>]        (CLAUDE_CONFIG_DIR passed to agent runs and used for Claude Code sessions)
             [--agent <program>] [--agent-model <name>] [--profile <name>] [--max-runs <n>]   (the claude CLI that runs Ask and Agent requests)
             [--separate <dir>] [--separate-device mps|cpu]  (the local model that splits sound for listen)
  demo       [--port 4810] [--data <dir>] [--keys <dir>] [--board <dir>] [--cache <dir>] [--clips <dir>] [--no-serve]
                                            (creates a synthetic film with parts, versions, threads, a finished run and a live run, then serves it)
  doctor     [--data <dir>] [--keys <dir>] [--port 4756] [--cache <dir>] [--separate <dir>] [--agent <program>]
             [--claude-projects <dir>] [--separate-device mps|cpu] [--backups <dir>] [--agents <dir>] [--json]
                                            (what this Mac has and lacks for cut0, each with the step that fixes it;
                                             needs no daemon, changes nothing and fetches nothing;
                                             exit 0 when nothing stops cut0 from starting, 1 when something does)
  service    install [--data <dir>] [--port 4756] [the folder and program options of serve]
             | uninstall | status [--json]
                                            (a launch agent that starts cut0 at login and again if it crashes,
                                             with its output in the data folder's daemon.log; installed
                                             again, it keeps every option that is not named)
             [--agents <dir>] [--loader <program>]
                                            (another folder for the agent file and another program to load it
                                             than ~/Library/LaunchAgents and launchctl)
  listen-check --url <page> [--start <s>] [--seconds 10] [--browser default|<bundle id>] | --app <bundle id> | --pid <pid>
             [--separate <dir>] [--separate-device mps|cpu]
                                            (listens once on this Mac and prints the numbers; nothing is kept)
  backup                                    (a backup of the database now, with the lead token; kept for 30 days)
  restore    [<backup>] [--data <dir>] [--keys <dir>] [--backups <dir>] [--replace]
                                            (puts a backup in the place of the database, with cut0 stopped; without
                                             one it lists them. --replace: also when the database holds anything newer)
  import-board --project <id> [--from http://127.0.0.1:4747]
                                            (decisions, answers and media of an earlier board, read with GET only)
  import-fcp --project <id> [--library <name>] [--backups-root <dir>] | --bundle <x.fcpbundle> | --copy <dir>
                                            (a Final Cut library, from its newest finished backup by default)
             --watch [--off]                (read again after each new finished backup, at background QoS)
  board-link [--data <dir>] [--keys <dir>]       (prints the one-time link that opens the board)
  passkeys   verify [--data <dir>] [--pin "<fingerprint>"]...
                                            (checks every owner event against the passkeys in the log, and
                                             with pins, each passkey against the fingerprint kept at enrolment)
  lost-key   [--data <dir>] [--keys <dir>] [--start-new-chain]
                                            (what can be done when the key of the log is not to be found; changes
                                             nothing unless --start-new-chain is given)
  token      mint --lane <name> [--scopes read,propose,post,export] [--model <name>] [--role <job>] [--title <work>] [--goal <team goal>]
             [--project <id> [--scene <scene> | --thread <thread>]] | revoke --lane <name>
  use        [<folder>] [--footage <dir>]... [--project <id>] [--title <name>] [--for <program>] [--lane <chat>] [--show] [--wait] [--again]
                                            (run by an agent in the folder it works in, when the person says "use cut0":
                                             it looks at the folder, and prints the line with the one page on which they
                                             say yes to all of it. Nothing is on before that. --wait stays until they have
                                             answered; --again asks once more after a no. --for: which program the
                                             agent runs in, where cut0 cannot tell (codex, gemini, cursor, zed,
                                             antigravity, claude-desktop); --lane: which chat of the folder it is, where
                                             several are; --show prints what would be written in that
                                             program's settings, and asks nothing)
  films      [propose '<changes.json>' | propose --file <changes.json>] [--again] [--wait]
                                            (run by an agent when the person is confused about their films, or something
                                             came into the wrong one: every film with its folders, its chats, what waits
                                             and what looks wrong. propose puts a list of changes to the person as one
                                             question: rename, take_out, move, take_off, bring_back. Nothing changes
                                             before their press, nothing is deleted, and one press undoes it)
  call       [<tool>] ['<json>' | --file <args.json>] [--about] [--lane <chat>]
                                            (one of cut0's tools, as the chat that is on in this folder; without one it
                                             lists them, and --about says what one takes)
  mcp        [--lane <chat>] [--keys <dir>]  (cut0's tools for a chat that is on, through a program the chat keeps
                                             running: a chat's settings run it, and it finds cut0 again by itself)
  connect    --lane <name> [the options of token mint] [--json]
                                            (mints the lane's token and prints the one claude mcp add line that
                                             connects an agent chat; --json prints the .mcp.json entry instead)
  disconnect --lane <name>                  (revokes the lane's token and prints the claude mcp remove line)
  profile    list [--keys <dir>] [--data <dir>] [--json]
             | set <name> [--claude-config <dir>] [--agent <program>] [--model <name>] [--routing same|tiered] [--note <text>] [--activate] [--keys <dir>] [--data <dir>] [--json]
             | use <name|default> [--keys <dir>] [--data <dir>] [--json]
             | remove <name> [--keys <dir>] [--data <dir>] [--json]
                                            (switch agent/account profiles in one step without breaking connected lanes or hooks)
  hooks      show | add [--tools] | remove <chat> [--folder <dir>] [--yes]
                                            (what lets a Claude Code chat hear cut0 by itself, in the settings of the
                                             project in this folder: shown, then put in with your yes, and taken out;
                                             with --tools the chat's tools come through cut0 mcp from then on)
  hook       <chat> [--wait] [--again] [--as <program>]
                                            (what those lines run; it reads Claude Code's words on its standard input,
                                             or those of the program named)
  ingest     --project <id> --folder <dir> [--title <text>] [--reference] [--skip a,b] [--derived]
             --project <id> --retry-failed [all | <cause>]
                                            (queue failed jobs again, finished work never: those whose cause is put
                                             right, such as a tool that is here now; all of them; or those of one
                                             cause, such as ffprobe, as status names it)
  status     [--project <id>]
  find       <words> [--project <id>] [--type asset|claim|observation|post|owner_words|decision|precedent|...]
             [--phrasing <text>]... [--scene <scene>] [--topics song,pace]
  brief      --project <id> [--scene <scene>] [--topics song,pace]
             [--session <id>] [--helper <id>] [--lane <chat>] [--wait]   (without a project: the short one a chat starts with;
                                             --wait gives a busy cut0 up to a minute)
  check      <version file | version id | name of a cut> [--lane <chat>] [--wait]   (what is wrong with a version or a whole cut, and how its songs change)
             --at step|end --session <id> [--helper <id>] [<file> ...]   (only what this session was not told)
  run        [--keys <dir>] [--data <dir>] <command> [its arguments]
                                            (a heavy command, such as ffmpeg, inside the limits of Settings, This Mac:
                                             it waits for its turn, and is stopped with all it started when it takes
                                             more memory or time than a job may; its own exit code, 137 stopped for
                                             memory, 124 for time; needs no daemon)
  read       <cut0:// address>
  md         --project <id> --out <dir>      (writes brief, precedents, decisions and glossary as read-only .md)
  propose    --project <id> --file <claims.json>       (a JSON list of claims)
  post       --file <post.json>
  withdraw   <question>... --project <id> --why <text>
                                            (takes back questions nobody needs to answer any more, such as d12 or p7:
                                             as the lead those the lead asked, an import's among them; with a chat's
                                             token its own. One the owner has answered stands)
  inbox      [--session <id>] [--helper <id>] [--lane <chat>]  (what the owner decided since it last heard, or nothing)
             --after <n> | --json
  checkpoint [--done <text>] [--next <text>] [--cursor <n>]
  resume
  export     --project <id> --name <name> --ranges <id or address>,... [--rate 25]
  relay      --post <id> --text <the owner's words> [--option <id>] [--chat-time <iso time>]
  kit        begin <dir> [--asked <file>] [--day "<yyyy-mm-dd> [<hh:mm>]"] [--wait] [--project <id>]   (all a first cut needs, on one page)
             | init <dir> [--title <text>] [--project <id>] [--fps <rate>] [--parts <a,b>] [--parts-dir <rel>] [--width <px>] [--height <px>] [--loud <LUFS>] [--force] [--data <dir>]
             | columns                      (what goes into each column of a list)
             | clips <dir> [--project <id>]
             | footage <dir> [--sheets <folder>] [--day <yyyy-mm-dd> | --happening <name>] [--limit <n>] [--project <id>]
             | look <dir> [--write <file>] [--pages <n>] [--shares <n> | --from <happening> --to <happening>] [--happening <name>[,<name>]] [--project <id>]   (picture pages of what nobody looked at yet, and what was seen written down)
               [--clip <name>[:<from>-<to>]]... [--file <video>] [--from <s>] [--to <s>] [--stills <n>] [--lift]   (clips, or any video file, closely)
             | watched <dir> [<list>...] [--how <text>] [--project <id>]   (what agents wrote who watched the clips, taken in once; with no list, how far the watching is)
             | keep-out <dir> [<list>...] [--project <id>]   (what is never to be used in the film, and what the person is asked about first, handed over once; with no list, what stands on it)
             | places <dir> [<list>...] [--project <id>]   (which clips were filmed at which place, by its name, taken in once; with no list, which places have a name)
             | compare <dir> --made <picture> --real <picture>... [--project <id>]   (how far the colours and the light of a picture that was built lie outside of those of real ones)
             | song <dir> --names | song <dir> --length <s> [--song <file>] [--within <s>] [--big-at <s>] [--big <s>] [--ends own|fade|any] [--start own|any|<s>] [--keep <from-to>]... [--without <from-to>]... [--use <n>]... [--project <id>]
             | stories <dir> [<story>|chosen] [--project <id>]   (the ways to tell the film, and what to know before you offer one)
             | room [<dir>] [--project <id>]   (how full this Mac is, how fast that goes, and which folders of the film take the room)
             | taste [<id>]                 (what they keep for all their films, and where the file and the clip of one lie)
             | lay <dir> [<story file>] [--story [<story>]] [--say "<line>"]... [--make] [--name <ver>] [--told <text>] [--happens "<part>=<text>"]... [--why "<part>=<text>"]... [--replies <file>] [--set-ups <file>] [--instead] [--first-minute|--whole] [--no-clock] [--encoder auto|hw|sw] [--project <id>]
             | used <dir> --name <ver> --list <file> [--songs <file>] [--replies <file>] [--file <movie>] [--project <id>]   (the pieces and songs a film built elsewhere is made of, and what became in it of what you said)
             | shown [<dir>] [--part <part>] [--idea <name>] [--answer liked|yes|partly|no] [--after <n>] [--like <id>] [--try <n>] [--chat <id>] [--project <id>]   (the movies you sent in this chat, with what they typed next)
             | voices <dir> [--since <cut>] [--project <id>]
             | preview <dir> [--name <ver>] [--declared <parts>] [--told <text>] [--happens "<part>=<text>"]... [--why "<part>=<text>"]... [--replies <file>] [--set-ups <file>] [--sent] [--first-minute|--whole] [--no-clock] [--encoder auto|hw|sw] [--project <id>] [--force]
             | send <dir> [--name <ver>] [--declared <parts>] [--told <text>] [--happens "<part>=<text>"]... [--why "<part>=<text>"]... [--replies <file>] [--set-ups <file>] [--instead] [--first-minute|--whole] [--no-clock] [--encoder auto|hw|sw] [--project <id>] [--force]
             | try <dir> --part <part> --name <name> --why <text> [--asked <their words>] [--from <cut or version>] [--list <file>] [--encoder auto|hw|sw] [--project <id>] [--force]
             | audition <dir> --part <part> --with <song>[@<s>]... [--on <s>] [--asked <their words>] [--from <cut or version>] [--encoder auto|hw|sw] [--project <id>]   (one part with up to three songs, to choose from)
             | next <dir> [--use "<part>=<version>"]... [--from <cut>] [--name <ver>] [--told <text>] [--no-clock] [--encoder auto|hw|sw] [--project <id>]
             | export <dir> [--to <file>] [--name <ver>] [--res 720p|1080p|4k] [--color hlg|sdr] [--codec h264|prores] [--encoder auto|hw|sw] [--preview <file>] [--no-verify] [--project <id>] [--force]
             | inspect <dir> [--prev <ver>] [--cur <ver>] [--declared <parts>] [--project <id>]
             | helpers <voice-clean|stabilize|vertical|contact-sheet|crop-sheet|credits-table>
               [--in <file>] [--out <file>] [--much <0..100>] [--strength <name>] [--loudnorm] [--smoothing <n>] [--zoom <n>] [--compare <file>]
               [--start <s>] [--end <s>] [--width <px>] [--height <px>] [--cols <n>] [--rows <n>] [--sheet <file>] [--asset <id>] [--encoder auto|hw|sw] [--project <id>]
                                            (project-agnostic film kit: scaffold TSVs, render < 30 MB phone
                                             previews, enforce declared changes, export full MP4/MOV without
                                             Final Cut, and run local real-footage helpers)

  Every command but run, serve, demo, doctor, service, board-link, passkeys, lost-key, restore and listen-check talks to the
  daemon at --api or on --port, or to the one that runs on --data <dir>, and to no other when one of these is given (by
  default where the cut0 of the usual data folder last started, else http://127.0.0.1:4756), with the token in
  CUT0_LANE_TOKEN or --token. token, connect, disconnect, ingest, status, backup, withdraw, import-board and
  import-fcp use the lead's token from --data <dir>/lead.token when neither is given.
  The key folder (--keys) holds the log key, the log head, the startup checkpoint and the owner session; by default it
  is in ~/Library/Application Support/cut0. --verify-full bypasses the startup checkpoint and checks the whole chain and views.
  A data folder that was moved finds its key folder there again.
  --accept-log starts even when the log does not match its chain or head, and says so in the log.
  --new starts an empty log where cut0 would ask about the one that was there before.`;

// How cut0 run works, where its line in the usage is too short to go by.
const RUN = `usage: cut0 run [--keys <dir>] [--data <dir>] <command> [its arguments]

  Put it before a heavy command, such as ffmpeg or a script that cuts video: cut0 run ffmpeg -i in.mov out.mp4
  The command runs in this folder, with its own input and output. What follows it is its own: cut0's options stand before it.

  Its turn    It waits until a place among the jobs at once and enough memory are free, and says so when it waits.
              The chats take turns, and a film with the first place goes ahead.
  Its limits  It is stopped, with all it started, when it takes more memory or time than a job may. They are in cut0
              under Settings, This Mac, and only the person sets them.
  Exit code   The command's own. 137: stopped for memory. 124: stopped for time. 127, 126: no such command, or it may not be run.

  It needs no running cut0. Inside another cut0 run it takes no second place. cut0 run cut0 ... runs a command of cut0's own.`;

// The help of one command: its part of the usage, so that it is said in one place.
function helpOf(cmd) {
  if (cmd === 'run') return RUN;
  const lines = USAGE.split('\n'); const at = lines.findIndex((l) => l.startsWith(`  ${cmd} `) || l === `  ${cmd}`); if (at < 0) return USAGE;
  const end = lines.findIndex((l, i) => i > at && !l.startsWith('   ')); const part = lines.slice(at, end).map((l) => l.slice(2));
  return [`usage: cut0 ${part[0].replace(/ +/, ' ')}`, ...part.slice(1).map((l) => `  ${l}`), '', '  cut0 help says which cut0 a command talks to, and names the other commands.'].join('\n');
}

const defaultData = () => usualData();

const dataOf = (a) => path.resolve(a.data ?? defaultData());

// The key folder of the data folder a command is for, found again after a move, or null while there is
// no data folder.
async function keysOf(a) {
  if (typeof a.keys === 'string') return path.resolve(a.keys);
  const { lastKeyDirOf } = await import('../src/key-folder.mjs');
  try { return lastKeyDirOf(fs.realpathSync.native(dataOf(a))); } catch { return null; }
}

// The same, when there is one.
async function keysThere(a) {
  const dir = await keysOf(a);
  return dir && fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ? dir : null;
}

// The data folder, which --keys says too: a key folder keeps whose it is.
async function dataHere(a) {
  if (typeof a.data === 'string' || typeof a.keys !== 'string') return a.data;
  return (await import('../src/key-folder.mjs')).readRecord(path.resolve(a.keys))?.data;
}

// The port of the cut0 that runs on this data folder now, as the folder says, or null when none does.
// One whose port is not known from there last wrote it in its key folder. One that is still starting
// has none yet, and a command at work on the folder never has.
async function ownPort(a) {
  const has = await holderOf(dataOf(a)).catch(() => null);
  if (!has || has.what || (has.state === 'starting' && !has.port)) return null;
  const keys = has.port ? null : await keysOf(a);
  return has.port ?? (keys && lastPort(keys));
}

// A cut0 that is still starting on this data folder answers nothing yet, and is not to be started.
async function notStarting(a) {
  const has = await holderOf(dataOf(a)).catch(() => null);
  if (has?.state === 'starting' && !has.port) throw new Said(notThere(has, { data: dataOf(a) }), 1);
}

// Where the daemon is: --api, --port or where the cut0 of the --data folder runs; with none of them
// CUT0_API, else where the usual data folder's cut0 runs, or last started. A command that was told which
// cut0 to ask asks that one or none: what runs on another folder or port holds other films.
async function apiOf(a) {
  if (typeof a.api === 'string') return a.api;
  const port = a.port === undefined ? null : Number(a.port);
  if (typeof a.data === 'string') {
    const dir = dataOf(a);
    const has = await holderOf(dir).catch(() => undefined);
    if (has !== undefined) {
      const at = await ownPort(a);
      if (!at) throw new Said(notThere(has, { data: dir, port: port ?? lastPort(await keysOf(a) ?? '') }), 1);
      if (port && port !== at) throw new Said(`The cut0 of the data folder ${dir} runs on port ${at}, not on ${port}. Nothing was asked of either.`);
      return `http://127.0.0.1:${at}`;
    }
  }
  if (port) return `http://127.0.0.1:${port}`;
  if (!process.env.CUT0_API) {
    const keys = await keysOf(a);
    if (typeof a.keys === 'string' && typeof a.data !== 'string') {
      const port = keys && lastPort(keys);
      if (port) return `http://127.0.0.1:${port}`;
    }
    const at = await ownPort(a);
    if (!at) await notStarting(a);
    const port = at ?? (keys && lastPort(keys));
    if (port) return `http://127.0.0.1:${port}`;
  }
  return process.env.CUT0_API || 'http://127.0.0.1:4756';
}

// What the daemon is asked with: { token, from }, from 'given', 'lead' or null.
function keyOf(a) {
  const given = a.token ?? process.env.CUT0_LANE_TOKEN;
  if (given) return { token: given, from: 'given' };
  if (a.lead) {
    const f = path.join(dataOf(a), 'lead.token');
    if (fs.existsSync(f)) return { token: fs.readFileSync(f, 'utf8').trim(), from: 'lead' };
  }
  return { token: null, from: null };
}

// One request to the daemon: { status, out }, or { why, cause } when it was not made or not answered.
// The lead's key goes only to the cut0 that shows it knows it (src/lead-door.mjs).
// here: with no key given it is asked as the chat that works in this folder, as `cut0 call` is, where there is one.
async function ask(a, method, route, body, { here = false } = {}) {
  const other = typeof a.api === 'string';
  const api = a.api = await apiOf(a);
  const { token, from } = keyOf(a);
  if (from === 'lead') return (await import('../src/lead-door.mjs')).askAsLead(api, token, { method, route, body });
  if (here && !token && !a.lead && !other) {
    const r = await (await import('../src/setup/call.mjs')).askHere(await keysOf(a), api, { method, route, body });
    if (r) return r;
  }
  let res;
  try {
    res = await fetch(api + route, {
      method, redirect: 'error', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) { return { why: 'none', cause: e.cause?.code ?? e.message }; }
  return { status: res.status, out: await res.json().catch(() => ({})) };
}

// One request to the daemon. Returns { code } on failure (said on stderr), or { code: 0, out }.
async function send(a, method, route, body) {
  const r = await ask(a, method, route, body, { here: true });
  const { from } = keyOf(a);
  const data = dataOf(a);
  if (r.why) {
    const { line, code } = notSent(r, { api: a.api, data, named: typeof a.data === 'string' ? data : null });
    console.error(line);
    return { code };
  }
  if (r.status < 200 || r.status > 299) {
    const key = keyLine(r.status, { from, lead: a.lead === true, data, api: a.api });
    console.error([...(key && r.status === 401 ? [] : [r.out.line ?? JSON.stringify(r.out)]), ...(key ? [key] : [])].join(' '));
    return { code: r.status >= 500 ? 1 : 2 };
  }
  return { code: 0, out: r.out };
}

// Whether what came back for a new key is one, said when it is not: nothing else is printed as a key
// or put in a line to paste.
async function gotKey(a, out) {
  if ((await import('../src/own-keys.mjs')).isKey(out.token)) return true;
  console.error(`What answered at ${a.api} gave no key, so there is nothing to paste. Look at what runs there, or name your cut0 with --api.`);
  return false;
}

// What is wrong with a version or a cut: its line counts it, and what is to be put right first stands under it in full.
const firstToo = (out) => {
  const first = (out.problems ?? []).filter((x) => x.blocking);
  return first.length ? [out.line, ...first.map((x) => `- ${Number.isFinite(x.at_s) ? `At ${x.at_s} s: ` : ''}${x.says}`), ...(out.problems.length > first.length ? ['With --json you get the rest too.'] : [])].join('\n') : out.line;
};
async function call(a, method, route, body, words = (out) => out.line) {
  const { code, out } = await send(a, method, route, body);
  if (code) return code;
  const mints = route === '/api/tokens';
  if (mints && !(await gotKey(a, out))) return 1;
  console.log(a.json ? JSON.stringify(out) : words(out) ?? JSON.stringify(out, null, 2));
  if (mints && a.json === undefined) console.log(out.token);
  return 0;
}

// The body of a mint: the lane, and the options token mint and connect share.
const mintBody = (a) => ({
  lane: a.lane, ...(a.scopes ? { scopes: String(a.scopes).split(',') } : {}), ...(typeof a.model === 'string' ? { model: a.model } : {}),
  ...Object.fromEntries(['role', 'title', 'goal', 'project', 'scene', 'thread'].filter((k) => typeof a[k] === 'string').map((k) => [k, a[k]])),
});

// Connect an agent chat in one step: mint the lane's token, then print the one line that adds cut0
// to Claude Code's own settings for the folder the line is run in (local scope: nothing is written
// into that folder). With --json, the .mcp.json entry for other MCP clients. The token goes to this
// terminal only. A chat connected with no --project hears of all films, which is said; where there is one
// film alone it is connected to that one.
async function connect(a) {
  a.lead = true;
  const { connectLine } = await import('../src/connect.mjs');
  let hears = null;
  if (typeof a.project !== 'string') {
    const read = await send(a, 'GET', `/api/read?uri=${encodeURIComponent('cut0://projects')}`);
    if (read.code) return read.code;
    const films = read.out.projects ?? [];
    if (films.length === 1) a.project = films[0].id;
    hears = films.length === 1 ? `Hears Of: ${films[0].title ?? films[0].id}, the one film there is.`
      : 'Hears Of: All Films. For one alone, pick This Film for it in cut0 (Settings, Chats), or connect it with --project <id>.';
  }
  const { code, out } = await send(a, 'POST', '/api/tokens', mintBody(a));
  if (code) return code;
  if (!(await gotKey(a, out))) return 1;
  const url = `${a.api.replace(/\/+$/, '')}/mcp`;
  if (a.json) {
    console.log(JSON.stringify({ mcpServers: { cut0: { type: 'http', url, headers: { Authorization: `Bearer ${out.token}` } } } }, null, 2));
    if (hears) console.error(hears);
    return 0;
  }
  // The second half of the line turns the chat's hooks on, with a yes of its own (src/agent-loop/).
  const keyDir = await keysThere(a);
  console.log(connectLine(a.api, { lane: out.lane ?? a.lane, token: out.token, keyDir }));
  if (hears) console.log(hears);
  console.log(`Paste it into a terminal in the agent chat's folder: it adds cut0 to Claude Code's own settings for that folder and writes nothing into it${keyDir ? ' until you say yes to what it shows next, which lets the chat hear cut0 by itself' : ''}.`);
  console.log('Then restart the chat, or open /mcp in it, and ask it to show you footage: a few clips come back with their times and reasons, to play in the chat or at one address, in place of a sheet of frames.');
  return 0;
}

async function disconnect(a) {
  a.lead = true;
  const { disconnectLine } = await import('../src/connect.mjs');
  const { code } = await send(a, 'POST', '/api/tokens/revoke', { lane: a.lane });
  if (code) return code;
  const keyDir = await keysThere(a);
  const held = (await import('../src/agent-loop/connection.mjs')).foldersOf(keyDir, a.lane).length > 0;
  console.log(disconnectLine(a.lane, held ? keyDir : null));
  console.log(`Revoked ${a.lane}'s token. Paste the line into a terminal in the agent chat's folder to take cut0 out of its settings.`);
  return 0;
}

const readFileJson = (f) => {
  if (typeof f !== 'string') throw new Said('This command needs --file <a JSON file>.');
  const text = fs.readFileSync(path.resolve(f), 'utf8');
  try { return JSON.parse(text); } catch (e) { throw new Said(`${f} is not valid JSON: ${e.message}. Correct it, then run this again.`); }
};
// The scene a find or a brief is for. A --part left from before scenes is sent as it is, so the
// daemon refuses it with the fix.
const scenePart = (a) => ({ ...(typeof a.scene === 'string' ? { scene: a.scene } : {}), ...(a.part !== undefined ? { part: a.part } : {}) });

// The project's Markdown views as files an agent can read with its own tools. Each file is read-only
// (mode 444) and is replaced whole on every run: edits to it change nothing in cut0.
async function markdownFiles(a) {
  if (typeof a.project !== 'string' || typeof a.out !== 'string') { console.error('md needs --project <id> and --out <dir>'); return 2; }
  const api = await apiOf(a);
  const token = a.token ?? process.env.CUT0_LANE_TOKEN;
  const dir = path.resolve(a.out);
  fs.mkdirSync(dir, { recursive: true });
  const read = (uri) => fetch(`${api}/api/read?uri=${encodeURIComponent(uri)}`, { redirect: 'error', headers: token ? { authorization: `Bearer ${token}` } : {} });
  for (const view of ['brief', 'precedents', 'decisions', 'glossary', 'bible']) {
    let res;
    try {
      res = await read(`cut0://md/${a.project}/${view}`);
    } catch (e) {
      const { line, code } = noAnswer(api, e.cause?.code ?? e.message);
      console.error(line);
      return code;
    }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { console.error((res.status === 401 && keyLine(401, { from: token ? 'given' : null, api })) || (out.line ?? JSON.stringify(out))); return res.status >= 500 ? 1 : 2; }
    // A long view comes in parts, each ending with where the next one is: the file is the whole of it.
    for (let left = out.markdown_left_out; left;) {
      const next = await read(left.read).then((r) => (r.ok ? r.json() : null), () => null);
      if (typeof next?.markdown !== 'string') { console.error(`${view}.md was not read to its end, so it is not written. Run the same command again.`); return 1; }
      out.markdown = `${out.markdown.slice(0, out.markdown.lastIndexOf('\n\n'))}\n${next.markdown}`;
      left = next.markdown_left_out;
    }
    const file = path.join(dir, `${view}.md`);
    if (fs.existsSync(file)) fs.chmodSync(file, 0o644);
    const tmp = `${file}.part-${process.pid}`;
    fs.writeFileSync(tmp, out.markdown, { mode: 0o644 });
    fs.renameSync(tmp, file);
    fs.chmodSync(file, 0o444);
  }
  console.log(`Wrote brief.md, precedents.md, decisions.md and glossary.md for ${a.project}, read-only.`);
  return 0;
}

// Verify later, from the database alone (read only): the daemon need not run. Fingerprints are
// never printed, only whether each passkey matches one the owner kept.
async function passkeys(a, rest) {
  if (rest[0] !== 'verify') { console.error('usage: cut0 passkeys verify [--data <dir>] [--pin "<fingerprint>"]...'); return 2; }
  const file = path.join(path.resolve(a.data ?? defaultData()), 'cut0.db');
  if (!fs.existsSync(file)) { console.error(`no database at ${file}: give --data <dir>`); return 2; }
  const { DatabaseSync } = await import('node:sqlite');
  const { auditPasskeys } = await import('../src/passkey-audit.mjs');
  const db = new DatabaseSync(file, { readOnly: true });
  let r;
  try { r = auditPasskeys(db, { pins: a.pin.length ? a.pin.map(String) : null }); } finally { db.close(); }
  if (a.json) { console.log(JSON.stringify(r)); return r.ok ? 0 : 2; }
  const now = r.credentials.filter((c) => c.active).length;
  console.log(`Passkeys in the log: ${r.credentials.length}, ${now} enrolled now.`);
  for (const c of r.credentials) {
    const pin = c.pinned === null ? 'no pin given' : c.pinned ? 'matches a pin' : 'NOT PINNED: its fingerprint matches none you gave';
    console.log(`  ${c.id}  ${c.how} ${c.added}, ${c.active ? 'enrolled' : 'removed'}, ${pin}`);
  }
  console.log(`Owner events: ${r.owner_events}; ${r.signed} signed with a passkey and verified; ${r.before_enrolment} before the first passkey.`);
  if (r.problems.length) for (const p of r.problems) console.log(`  event ${p.event} (${p.kind}): ${p.why}`);
  else console.log('No problems found.');
  return r.ok ? 0 : 2;
}

// One listen on this Mac, without the daemon: the numbers, or what stood in the way.
async function listenCheck(a) {
  const { listen, createListenTool, separateCommand } = await import('../src/listen.mjs');
  const seconds = Number(a.seconds ?? 10);
  const source = typeof a.url === 'string' ? { url: a.url, start_s: Number(a.start ?? 0), ...(typeof a.browser === 'string' ? { browser: a.browser } : {}) } : typeof a.app === 'string' ? { bundle: a.app } : a.pid ? { pid: Number(a.pid) } : null;
  if (!source) { console.error('listen-check needs what to listen to: --url <page>, --app <bundle id> or --pid <pid>.'); return 2; }
  if (!Number.isFinite(seconds)) { console.error(`--seconds ${a.seconds} is not a number: give how long to listen, for example --seconds 10.`); return 2; }
  const bin = await createListenTool({ log: (l) => console.error(l) })();
  const separate = typeof a.separate === 'string' ? separateCommand(a.separate, typeof a['separate-device'] === 'string' ? a['separate-device'] : 'mps') : null;
  const r = await listen({ capture: [bin], separate, source, seconds, log: (l) => console.error(l), onEvent: (e) => { if (e.line) console.error(e.line); } }).done;
  console.log(r.line);
  if (r.status !== 'done') return r.status === 'failed' ? 1 : 2;
  const { loudness, ...rest } = r.measures;
  console.log(JSON.stringify({ title: r.title, from_s: r.from_s, separated: r.separated, ...rest, loudness: { t0: loudness.t0, step: loudness.step, points: loudness.mix.length } }, null, 2));
  return 0;
}

// What this Mac has and lacks for cut0, with no daemon. Nothing is changed and nothing is fetched.
// The command ends once the list is out, so a lookup the system never answers (a folder on a
// volume that went away) cannot keep it open, and a stop takes the programs it asked with it.
async function doctor(a) {
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(s, () => process.exit(1));
  const { runDoctor, doctorText } = await import('../src/doctor.mjs');
  const str = (k) => (typeof a[k] === 'string' ? a[k] : undefined);
  const r = await runDoctor({
    dataDir: a.data ?? defaultData(), usualData: defaultData(), keyDir: str('keys'), backupDir: str('backups'), port: a.port !== undefined ? Number(a.port) : undefined, cacheDir: str('cache'),
    claudeProjects: str('claude-projects'), agent: str('agent'), separate: str('separate'), separateDevice: str('separate-device'), agentsDir: str('agents'),
  });
  await new Promise((done) => process.stdout.write(a.json ? `${JSON.stringify(r, null, 2)}\n` : doctorText(r), done));
  process.exit(r.ok ? 0 : 1);
}

// cut0 as a launch agent: started at login and again if it crashes. --agents <dir> and --loader
// <program> name another folder for the agent file and another program to load it than
// ~/Library/LaunchAgents and launchctl.
async function service(a, rest) {
  const what = rest[0];
  if (!['install', 'uninstall', 'status'].includes(what)) {
    console.error('usage: cut0 service install [--data <dir>] [--port 4756] [the folder and program options of serve] | uninstall | status [--json]');
    return 2;
  }
  const s = await import('../src/service.mjs');
  if (process.platform !== 'darwin' || typeof process.getuid !== 'function') { console.error('cut0 service starts cut0 with launchd, which is part of macOS.'); return 2; }
  const { runProgram, probePort } = await import('../src/doctor-probes.mjs');
  const { DEFAULT_PORT } = await import('../src/daemon.mjs');
  const agentsDir = typeof a.agents === 'string' ? path.resolve(a.agents) : s.defaultAgentsDir();
  const loader = typeof a.loader === 'string' ? a.loader : s.LOADER;
  // Asking launchd is quick; letting go of an agent can take as long as cut0 takes to stop.
  const base = { agentsDir, loader, load: (args) => runProgram(loader, args, { timeoutMs: args[0] === 'print' ? 5000 : 30000 }), uid: process.getuid(), probe: (p) => probePort(p) };
  const usual = { dataDir: defaultData(), port: DEFAULT_PORT };
  let r;
  if (what === 'install') {
    const { runDoctor } = await import('../src/doctor.mjs');
    const plan = s.planInstall({ given: a, text: (await s.agentState(agentsDir)).text, usual });
    // Ctrl-C in the middle leaves nothing half done: what was there is put back first.
    let stopped = false;
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { if (!stopped) console.error('Stopping. What was there before is put back first.'); stopped = true; });
    r = plan.refused ? { code: 2, lines: plan.refused }
      : await s.install({ ...base, ...plan, env: process.env, stopped: () => stopped, say: (l) => console.error(l), checks: (at) => runDoctor({ ...at, usualData: usual.dataDir, only: 'start' }) });
  } else if (what === 'uninstall') {
    r = await s.uninstall(base);
  } else {
    r = await s.status({ ...base, port: a.port !== undefined ? Number(a.port) : usual.port, dataDir: dataOf(a) });
    if (a.json) { const { code, lines, ...facts } = r; console.log(JSON.stringify(facts, null, 2)); return code; }
  }
  for (const l of r.lines) (r.code ? console.error : console.log)(l);
  return r.code;
}

// A backup put in the place of the database (src/restore.mjs), or the backups there are.
async function restoreBackup(a, rest) {
  const { restore } = await import('../src/restore.mjs');
  const r = await restore({
    backup: rest[0] ?? null, dataDir: a.data ?? defaultData(), given: typeof a.keys === 'string' ? a.keys : null, backupsDir: typeof a.backups === 'string' ? a.backups : null,
    replace: a.replace === true, onEvents: (n) => console.error(`read ${n} events`),
  });
  for (const l of r.lines) (r.code ? console.error : console.log)(l);
  return r.code;
}

// What can be done about a log whose key is not to be found (src/new-chain.mjs). It changes nothing
// without --start-new-chain.
async function lostKey(a) {
  const { lostKey: ask } = await import('../src/new-chain.mjs');
  const r = await ask({
    dataDir: a.data ?? defaultData(), given: typeof a.keys === 'string' ? a.keys : null, start: a['start-new-chain'] === true,
    onEvents: (n) => console.error(`read ${n} events`), log: (l) => console.error(l),
  });
  for (const l of r.lines) (r.code ? console.error : console.log)(l);
  return r.code;
}

// One address read with the key the command already used, or null when it cannot be read.
const asLead = (a, uri) => ask(a, 'GET', `/api/read?uri=${encodeURIComponent(uri)}`).then((r) => (r.status === 200 ? r.out : null));

// Add a folder of footage as the lead, and say what was found in it once the scan is through.
async function ingest(a) {
  a.lead = true;
  if (typeof a.project !== 'string') throw new Said('ingest needs a project to put the footage in: --project my-film. A name cut0 does not have yet makes a new one.');
  try { (await import('../src/refusal.mjs')).checkProjectId(a.project); } catch {
    throw new Said(`"${a.project}" cannot be a project's id: use lowercase letters, digits and dashes, for example --project my-film --title "My film".`);
  }
  const route = '/api/tools/ingest';
  const retry = a['retry-failed'];
  if (retry !== undefined) {
    const { WHYS } = await import('../src/ingest/why.mjs');
    if (retry !== true && ![...WHYS, 'all'].includes(retry)) throw new Said(`--retry-failed takes nothing after it, all, or one cause: ${WHYS.join(', ')}.`);
    return call(a, 'POST', route, { project: a.project, retry_failed: retry });
  }
  const { folderLine, scanLines } = await import('../src/cli-ingest.mjs');
  const names = typeof a.skip === 'string' ? a.skip.split(',').filter(Boolean) : [];
  const own = [dataOf(a), await keysOf(a)].flatMap((p) => { try { return p ? [fs.realpathSync(p)] : []; } catch { return []; } });
  const wrong = await folderLine(a.folder, { names, derived: a.derived === true, skip: own });
  if (wrong) throw new Said(wrong);
  // With no key given and nobody at a terminal it is an agent that runs this: a folder the film does not
  // have yet is the person's to add, on the page (src/setup/use.mjs).
  const person = process.stdin.isTTY === true || process.stdout.isTTY === true;
  if (!person && keyOf(a).from !== 'given' && fs.existsSync(a.folder)) {
    const theirs = ['skip', 'reference', 'derived'].filter((k) => a[k] !== undefined).map((k) => `--${k}`);
    if (theirs.length) throw new Said(`${theirs.join(' and ')} ${theirs.length > 1 ? 'are' : 'is'} for the person to give: this command is theirs to run, in Terminal.`);
    const asked = await (await import('../src/setup/use.mjs')).use({ ...a, footage: [a.folder] }, [], { ask, keysOf, dataOf, notSent: (r, x) => notSent(r, { api: x.api, data: dataOf(x), named: typeof x.data === 'string' ? x.data : null }), adds: true });
    if (asked === 'off') return (await send(a, 'GET', '/api/status')).code || 1;
    if (asked !== null) return asked;
  }
  const { code, out } = await send(a, 'POST', route, {
    project: a.project, folder: path.resolve(a.folder), title: a.title, reference: !!a.reference, ...(names.length ? { skip: names } : {}), ...(a.derived === true ? { derived: true } : {}),
  });
  if (code) return code;
  if (a.json) { console.log(JSON.stringify(out)); return 0; }
  console.log(String(out.line).replace(/ Progress: read\("[^"]*"\)\.$/, ''));
  const read = () => asLead(a, `cut0://project/${a.project}`);
  const said = await scanLines({ read, project: a.project, job: out.job, created: out.created === true, say: (l) => console.log(l) });
  for (const l of said.out) console.log(l);
  for (const l of said.err) console.error(l);
  return said.code;
}

// End here once what was said is out: whatever a half start left going ends with it.
const endNow = (code) => new Promise(() => { process.stdout.write('', () => process.stderr.write('', () => process.exit(code))); });

// Whether launchd started this (cut0 service). It starts again whatever ends with another code than 0,
// so there a start that cannot work is said in the log and ends with 0 (src/cli-serve.mjs).
const byLaunchd = (cmd) => cmd === 'serve' && process.env[SERVICE_ENV] === '1';
const refused = (cmd, line) => {
  if (!byLaunchd(cmd)) { console.error(line); return 2; }
  console.log(`${new Date().toISOString()} ${NOT_STARTED}${line}`);
  return 0;
};

async function main(argv) {
  const { own, command } = commandOf(argv);
  const a = parse(own);
  const [cmd, ...rest] = a._;
  const tool = (name, args) => call(a, 'POST', `/api/tools/${name}`, args);
  const old = cmd === undefined || cmd === 'help' || cmd === 'doctor' ? null : nodeLine();
  if (a.help !== undefined && cmd !== 'kit' && Object.hasOwn(COMMANDS, cmd ?? 'help')) { console.log(helpOf(cmd ?? 'help')); return 0; }
  if (cmd === 'help' && rest.length === 1 && rest[0] !== 'kit' && Object.hasOwn(COMMANDS, rest[0])) { console.log(helpOf(rest[0])); return 0; }
  const bad = old ?? (a.help !== undefined && cmd === 'kit' ? null : optionsLine(a));
  if (bad) return refused(cmd, bad);
  switch (cmd) {
    case 'run': {
      if (!command.length) return refused(cmd, 'Say which command: cut0 run ffmpeg -i in.mov out.mp4.');
      const { runCommand } = await import('../src/heavy/run.mjs');
      // `cut0 run cut0 kit ...` runs this very one, with the key folder it was given: also where no command cut0 is on the PATH.
      if (command[0] === 'cut0') command.splice(0, 1, process.execPath, fileURLToPath(import.meta.url), ...(typeof a.keys === 'string' && !command.includes('--keys') ? ['--keys', a.keys] : []));
      // The usual place of the limits is the key root itself, so no key folder is looked for.
      return endNow(await runCommand(command, { keyDir: a.keys || a.data ? await keysOf(a) : null }));
    }
    case 'serve': {
      const { startDaemon, DEFAULT_PORT } = await import('../src/daemon.mjs');
      const { runServe } = await import('../src/cli-serve.mjs');
      const { probePort } = await import('../src/doctor-probes.mjs');
      const at = { port: a.port !== undefined ? Number(a.port) : DEFAULT_PORT, data: dataOf(a), named: [a.keys, a.board, a.backups, a.cache] };
      at.check = async () => (await import('../src/doctor.mjs')).runDoctor({ dataDir: at.data, port: at.port, only: 'start', ...(typeof a.keys === 'string' ? { keyDir: a.keys } : {}) });
      const service = byLaunchd(cmd);
      delete process.env[SERVICE_ENV];
      const start = async () => startDaemon({
        port: at.port, dataDir: at.data, service, footage: a.footage, notes: a.notes,
        keyDir: typeof a.keys === 'string' ? a.keys : undefined, acceptLog: a['accept-log'] === true,
        verifyFull: a['verify-full'] === true, newLog: a.new !== undefined, usualData: defaultData(),
        backupDir: typeof a.backups === 'string' ? a.backups : undefined, remuxHevc: a['remux-hevc'] === true,
        cacheDir: typeof a.cache === 'string' ? a.cache : undefined,
        qos: a.qos === 'off' ? null : typeof a.qos === 'string' ? a.qos : undefined,
        boardDir: typeof a.board === 'string' ? a.board : undefined, loadLimit: a['load-limit'] ? Number(a['load-limit']) : undefined,
        claudeProjects: typeof a['claude-projects'] === 'string' ? a['claude-projects'] : undefined,
        claudeSkip: typeof a['claude-skip'] === 'string' ? a['claude-skip'] : undefined,
        agent: {
          usual: true, // a person's own cut0: with none named it starts claude, but not in a trial (agent-program.mjs)
          ...(typeof a.agent === 'string' ? { command: [a.agent] } : {}),
          ...(typeof a['agent-model'] === 'string' ? { model: a['agent-model'] } : {}),
          ...(typeof a.profile === 'string' ? { profile: a.profile } : {}),
          ...(typeof a['claude-config'] === 'string' ? { claudeConfigDir: path.resolve(a['claude-config']) } : {}),
          ...(a['max-runs'] !== undefined ? { maxRuns: Number(a['max-runs']) } : {}),
        },
        chooser: { usual: true }, // folders are chosen in the Mac's own window (src/ingest/choose.mjs)
        ...(typeof a.separate === 'string' ? { listen: { separate: (await import('../src/listen.mjs')).separateCommand(a.separate, typeof a['separate-device'] === 'string' ? a['separate-device'] : 'mps') } } : {}),
      });
      const code = await runServe({ start, at, asked: typeof a.data === 'string' ? at.data : null, probe: probePort, service });
      return code === null ? null : endNow(code);
    }
    case 'demo': {
      const { createDemo, demoPort } = await import('../src/demo.mjs');
      let demo;
      try {
        demo = await createDemo({
          port: await demoPort(a.port !== undefined ? Number(a.port) : undefined),
          begin: () => console.log('Making an example film out of test pictures and tones. It takes under a minute.'),
          dataDir: typeof a.data === 'string' ? a.data : undefined,
          keyDir: typeof a.keys === 'string' ? a.keys : undefined,
          boardDir: typeof a.board === 'string' ? a.board : undefined,
          cacheDir: typeof a.cache === 'string' ? a.cache : undefined,
          clipsDir: typeof a.clips === 'string' ? a.clips : undefined,
          quiet: true,
        });
      } catch (e) {
        const said = plainError(e, { named: [a.data, a.keys, a.board, a.cache] });
        if (!said) throw e;
        console.error(said.line);
        return endNow(2);
      }
      if (a['no-serve'] === true) {
        console.log(`Demo ready in ${demo.dataDir} (project ${demo.project}, completed ${demo.runs.completed}, live ${demo.runs.live}).`);
        await demo.stop();
        return 0;
      }
      // The link signs in as the owner: it is for the person at a terminal, never for a file or a pipe.
      if (process.stdout.isTTY === true) {
        console.log('The example film is ready. Open it in your browser with this link, which works once:');
        console.log(`  ${demo.boardLink}`);
      } else {
        const { quoted } = await import('../src/doctor-probes.mjs');
        console.log('The example film is ready. To see the one-time link that opens it:');
        console.log(`  node bin/cut0.mjs board-link --keys ${quoted(demo.keyDir)}`);
      }
      console.log('Nothing in it is real footage, and your own cut0 is not touched. Ctrl-C stops it.');
      console.log(`Its files are in ${demo.dataDir} and the two folders beside it, -keys and -footage: delete them when you are done.`);
      let stopping = false;
      const quit = async () => {
        if (stopping) return;
        stopping = true;
        await demo.stop();
        process.exit(0);
      };
      process.on('SIGINT', quit);
      process.on('SIGTERM', quit);
      process.on('SIGHUP', quit);
      return null;
    }
    case 'import-board':
      a.lead = true;
      return call(a, 'POST', '/api/import/board', { project: a.project, from: a.from ?? 'http://127.0.0.1:4747' });
    case 'import-fcp': {
      a.lead = true;
      const abs = (p) => (typeof p === 'string' ? path.resolve(p) : undefined);
      const source = a.bundle ? { bundle: abs(a.bundle) } : a.copy ? { copy: abs(a.copy) }
        : { backups: { ...(a['backups-root'] ? { root: abs(a['backups-root']) } : {}), ...(a.library ? { library: a.library } : {}) } };
      if (a.watch) {
        if (!source.backups) throw new Said('--watch reads the automatic backups: use --library and --backups-root, not --bundle or --copy.');
        return call(a, 'POST', '/api/import/fcp/watch', { project: a.project, ...source, on: !a.off });
      }
      const code = await call(a, 'POST', '/api/import/fcp', { project: a.project, ...source });
      if (code || a.json) return code;
      // A read shows nothing on the board until somebody says which of its projects make the film.
      const film = await asLead(a, `cut0://film/${a.project}`);
      if (film?.projects?.length && film.chosen?.length === 0) console.log('The board shows no film from it yet. Ask the connected chat to group the Final Cut projects that make the film into its parts, in order.');
      return code;
    }
    case 'backup':
      a.lead = true;
      return call(a, 'POST', '/api/backup', {});
    case 'board-link': {
      const keys = await keysOf(a);
      if (!keys) { console.error(`no data folder at ${dataOf(a)}: give --data, or start cut0 serve first`); return 2; }
      await notStarting(a);
      const f = path.join(keys, 'board-link');
      if (!fs.existsSync(f)) { console.error('no board link yet: start cut0 serve, which writes one'); return 2; }
      // A link is only good while the cut0 that wrote it runs: the next start writes another.
      const port = lastPort(keys);
      if (port && (await (await import('../src/doctor-probes.mjs')).probePort(port)).state === 'free') {
        console.error(`cut0 is not running, so its last link opens nothing. Start it: ${startStep({ port, data: typeof a.data === 'string' ? dataOf(a) : null })}, then run this again.`);
        return 1;
      }
      // It signs in whoever opens it: for the person at a terminal, as serve prints it, never into a pipe.
      if (process.stdout.isTTY !== true) { console.error('Run this yourself in Terminal: it signs you in.'); return 2; }
      console.log(fs.readFileSync(f, 'utf8').trim());
      return 0;
    }
    case 'listen-check': return listenCheck(a);
    case 'doctor': return doctor(a);
    case 'service': return service(a, rest);
    case 'passkeys': return passkeys(a, rest);
    case 'lost-key': return lostKey(a);
    case 'restore': return restoreBackup(a, rest);
    case 'token':
      a.lead = true;
      if (rest[0] === 'mint') return call(a, 'POST', '/api/tokens', mintBody(a));
      if (rest[0] === 'revoke') return call(a, 'POST', '/api/tokens/revoke', { lane: a.lane });
      console.error('Say which: cut0 token mint --lane <name>, or cut0 token revoke --lane <name>.');
      return 2;
    // Both ask the person something, with the lead's key and never a chat's own.
    case 'use':
    case 'films': {
      a.data ??= await dataHere(a);
      a.lead = true;
      const { [cmd]: run } = await import(`../src/setup/${cmd}.mjs`);
      return endNow(await run(a, rest, { readJson: readFileJson, ask, keysOf, dataOf, notSent: (r, x) => notSent(r, { api: x.api, data: dataOf(x), named: typeof x.data === 'string' ? x.data : null }) }));
    }
    case 'call': return endNow(await (await import('../src/setup/call.mjs')).callTool(a, rest, { keysOf, readJson: readFileJson }));
    case 'mcp': return endNow(await (await import('../src/mcp-stdio.mjs')).serveChat(a, { keysOf }));
    case 'connect': return connect(a);
    case 'disconnect': return disconnect(a);
    case 'profile': {
      const sub = rest[0] ?? 'list';
      if (!['list', 'set', 'use', 'remove'].includes(sub)) {
        console.error('usage: cut0 profile list | set <name> [--claude-config <dir>] [--agent <program>] [--model <name>] [--routing same|tiered] [--note <text>] [--activate] | use <name|default> | remove <name>');
        return 2;
      }
      const { listProfiles, setProfile, useProfile, removeProfile } = await import('../src/agent-profiles.mjs');
      const { keyDirOf, realOf } = await import('../src/key-folder.mjs');
      const dir = (await keysOf(a)) ?? keyDirOf(realOf(dataOf(a)));
      let out;
      if (sub === 'list') {
        out = listProfiles(dir);
        if (a.json) { console.log(JSON.stringify(out, null, 2)); return 0; }
        if (!out.profiles.length) { console.log('No saved agent profiles. Save one with: cut0 profile set work --claude-config ~/.claude-work --activate'); return 0; }
        for (const p of out.profiles) {
          const bits = [p.claude_config_dir && `config ${p.claude_config_dir}`, p.agent && `agent ${p.agent}`, p.model && `model ${p.model}`, p.model_routing && `routing ${p.model_routing}`, p.note].filter(Boolean);
          console.log(`${p.active ? '* ' : '  '}${p.name}${bits.length ? `  (${bits.join(', ')})` : ''}`);
        }
        return 0;
      }
      if (sub === 'set') {
        out = setProfile(dir, rest[1], {
          claude_config_dir: typeof a['claude-config'] === 'string' ? a['claude-config'] : undefined,
          agent: typeof a.agent === 'string' ? a.agent : undefined,
          model: typeof a.model === 'string' ? a.model : undefined,
          model_routing: typeof a.routing === 'string' ? a.routing : undefined,
          note: typeof a.note === 'string' ? a.note : undefined,
        }, { use: a.activate === true });
        if (a.json) console.log(JSON.stringify(out, null, 2));
        else console.log(`Saved profile ${out.name}${out.active === out.name ? ' (active)' : ''}.`);
        return 0;
      }
      if (sub === 'use') {
        out = useProfile(dir, rest[1]);
        if (a.json) console.log(JSON.stringify(out, null, 2));
        else console.log(out.active ? `Active profile: ${out.active}. Connected lanes and hooks stay intact.` : 'Active profile cleared (using default account).');
        return 0;
      }
      out = removeProfile(dir, rest[1]);
      if (a.json) console.log(JSON.stringify(out, null, 2));
      else console.log(`Removed profile ${out.removed}.`);
      return 0;
    }
    case 'ingest': return ingest(a);
    case 'status':
      a.lead = true;
      return call(a, 'GET', `/api/read?uri=${encodeURIComponent(a.project ? `cut0://project/${a.project}` : 'cut0://projects')}`);
    case 'find': return tool('find', {
      text: rest.join(' ') || undefined, project: a.project, type: a.type, ...(a.phrasing.length ? { phrasings: a.phrasing } : {}),
      ...scenePart(a), ...(typeof a.topics === 'string' ? { topics: a.topics.split(',').filter(Boolean) } : {}),
    });
    case 'brief':
      if (a.project === undefined && a.part === undefined && a.scene === undefined && a.topics === undefined) return endNow(await (await import('../src/cli-chat.mjs')).brief(a, { keysOf, apiOf }));
      return tool('brief', { project: a.project, ...scenePart(a), ...(typeof a.topics === 'string' ? { topics: a.topics.split(',').filter(Boolean) } : {}) });
    case 'md': return markdownFiles(a);
    case 'read': return call(a, 'GET', `/api/read?uri=${encodeURIComponent(rest[0] ?? '')}`, undefined, firstToo);
    case 'propose': return tool('propose', { project: a.project, claims: readFileJson(a.file) });
    case 'post': return tool('board_post', readFileJson(a.file));
    case 'withdraw':
      if (!rest.length) return refused(cmd, 'Say which: cut0 withdraw d12 p7 --project <id> --why "...".');
      a.lead = true;
      return tool('propose', { project: a.project, withdraw: rest.map((question) => ({ question, why: a.why.at(-1) })) });
    case 'inbox':
      if (a.after === undefined && a.json === undefined) return endNow(await (await import('../src/cli-chat.mjs')).inbox(a, { keysOf, apiOf }));
      return tool('board_inbox', a.after !== undefined ? { after: Number(a.after) } : {});
    case 'check': return endNow(await (await import('../src/cli-chat.mjs')).check(a, rest, { keysOf, apiOf }));
    case 'hook': return endNow(await (await import('../src/cli-chat.mjs')).hook(a, rest, { keysOf }));
    case 'hooks': {
      if (!['add', 'remove', 'show'].includes(rest[0])) { console.error('Say which: cut0 hooks show <chat>, cut0 hooks add <chat>, or cut0 hooks remove <chat>.'); return 2; }
      return (await import('../src/cli-chat.mjs')).hooks(a, rest, { keysOf, asLead: async (route, body) => send({ ...a, lead: true, data: await dataHere(a) }, 'POST', route, body) });
    }
    case 'checkpoint': return tool('lane_checkpoint', { done: a.done, next: a.next, ...(a.cursor !== undefined ? { cursor: Number(a.cursor) } : {}) });
    case 'resume': return tool('lane_resume', {});
    case 'export': return tool('export_fcpxml', { project: a.project, name: a.name, ranges: String(a.ranges ?? '').split(',').filter(Boolean), ...(a.rate ? { rate: String(a.rate) } : {}) });
    case 'relay': return tool('relay', { post: a.post, text: a.text, ...(a.option ? { option: a.option } : {}), chat_time: a['chat-time'] ?? new Date().toISOString() });
    case 'kit': {
      const [usualData, keyDir] = [await dataHere(a) ?? defaultData(), await keysOf(a)];
      return endNow(await (await import('../src/kit/cli.mjs')).runKitCli(a, rest, { usualData, port: lastPort(keyDir), keyDir,
        // While begin waits for the yes, it counts what is in the folder again, as cut0 use does.
        recounts: async (folder) => (await import('../src/setup/recount.mjs')).recounter(folder, (body) => ask({ ...a, lead: true, data: usualData }, 'POST', '/api/setup', body), { skip: [usualData, keyDir] }) }));
    }
    default: break;
  }
  if (cmd !== undefined && cmd !== 'help') { console.error(unknownCommand(cmd, Object.keys(COMMANDS))); return 2; }
  console.error(USAGE);
  return 0;
}

const argv = process.argv.slice(2);
try {
  const code = await main(argv);
  if (code !== null) process.exitCode = code;
} catch (e) {
  const a = parse(argv);
  const named = ['file', 'out', 'data', 'keys', 'board', 'backups', 'cache', 'bundle', 'copy'].map((k) => a[k]).filter((v) => typeof v === 'string');
  const said = plainError(e, { named, data: typeof a.data === 'boolean' ? null : dataOf(a) });
  // What comes here of a start by launchd is a part of cut0 that does not load: it will not next time.
  if (byLaunchd(a._[0])) { refused(a._[0], said?.line ?? String(e?.message ?? e).split('\n')[0]); if (!said) console.error(e); process.exit(0); }
  if (!said) throw e;
  console.error(said.line);
  process.exitCode = said.code;
}
