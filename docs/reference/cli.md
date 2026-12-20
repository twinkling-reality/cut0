# Command line

```sh
node bin/cut0.mjs <command> [options]
```

`npm start` runs `cut0 serve`. `node bin/cut0.mjs help` prints the usage.

Every command but `run`, `serve`, `demo`, `doctor`, `service`, `board-link`, `restore`, `lost-key`, `passkeys` and
`listen-check` talks to a running cut0, with the token in `CUT0_LANE_TOKEN` or `--token`.
It goes to the one you name, and to no other: `--api <address>`, `--port <number>` for one on this Mac, or
`--data <dir>` for the one that runs on that data folder. When none runs there it says so and asks
nothing. With none of these it goes to `CUT0_API`, else to the port the cut0 of the usual data folder
last started on, else to `http://127.0.0.1:4756`.
`token`, `connect`, `disconnect`, `ingest`, `status`, `backup`, `withdraw`, `import-board` and
`import-fcp` use the lead's token from `<data>/lead.token` when no token is given. `--data` defaults to `cut0-data`
next to the repository, and `--keys` names its key folder when it is not the default one. `--json`
prints the daemon's reply as JSON.

The lead's token goes only to the cut0 it belongs to, on this Mac: before it is sent, what answers has to
show that it knows that token already ([how](http-api.md#the-question-before-the-leads-token)). A cut0
from before this version cannot, and the command says to stop it and start it again.

## Options

A value follows its option, or an `=`: `--data <dir>` and `--data=<dir>` are the same. Every command
refuses an option it does not know, with the nearest one it does, and an option without the value it
needs (an empty one is none), a value given to one that takes none, or a word too many. Nothing has been
done then. `--help` after any command prints the usage.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Done. |
| 2 | Refused: the message says what to fix. |
| 1 | The daemon could not be reached, or failed. For `doctor`: something stops cut0 from starting. |

What you can put right is said in one line with the step that does it. A trace is printed only for a
fault in cut0 itself. [`cut0 run`](#run) gives back the exit code of the command it ran.

## run

```sh
cut0 run [--keys <dir>] [--data <dir>] <command> [its arguments]
```

Runs a heavy command, such as ffmpeg or a script that cuts video, inside
[the limits of this Mac](../how-to/limit-heavy-work.md). It waits for a place among the jobs at once and for
enough free memory, and says so when it waits longer than two seconds. Then the command runs in this shell,
with its own input and output. It is stopped, with all it started, when it takes more memory or time than
a job may, or runs more than 200 programs at once. A program it leaves running is stopped when it ends.

What cut0 says goes to standard error, each line starting with `cut0 run:`. It needs no cut0 to run and no
token. The options of cut0 stand before the command: all that follows it is the command's own. `--keys` or
`--data` is for a cut0 that was started with them.

| Code | Meaning |
| --- | --- |
| the command's own | It ended by itself. 128 and the number of the signal when a signal ended it. |
| 137 | Stopped: too much memory, too many programs, or the Mac ran short of memory and this was the biggest job. |
| 124 | Stopped: it ran longer than a job may. |
| 127, 126 | There is no such command, or it may not be run. |
| 2 | No command, or an option cut0 does not know. |

Inside another `cut0 run` it takes no second place: it is counted as part of the first.

## serve

Starts the daemon. It does not start, and says why, when its port is taken or when a cut0 already runs
on the same data folder, on any port: two would write one log. It names the port and the process that
has the folder ([One cut0 at a time](files.md#one-cut0-at-a-time)). Exit code 2 when it did not start.

| Option | Meaning |
| --- | --- |
| `--port <n>` | Port, 4756 by default. |
| `--data <dir>` | Data folder. |
| `--keys <dir>` | Key folder; by default a folder under `~/Library/Application Support/cut0/`, found again after the data folder was moved ([how](files.md#key-folder)). |
| `--footage <dir>` | A folder whose media the board may post and serve. Repeat for more. |
| `--notes <dir>` | A folder of the owner's notes (Markdown or text). Repeat for more. When a precedent quotes a note, cut0 finds the quote's current line there. |
| `--board <dir>` | Serve the board page's files from this folder instead of `src/board`. A folder that is, holds or sits in cut0's data, key, footage or notes folders, or holds the home folder, is refused. |
| `--cache <dir>` | Shared build cache folder for the built footage reader (`CUT0_EXTRACT_CACHE` sets the same default). Reuses the cached binary across fresh data folders and skips recompiling with `swiftc`. |
| `--load-limit <n>` | One-minute load average above which ingest jobs and agents' preview renders wait: by default the number of cores, at most 20. What the owner is looking at never waits. Without this option, the first steps of footage that was just added (its clips are found, copied small and looked at) go by how busy the cores are instead. |
| `--accept-log` | Start even when the log does not match its chain or head, and say so in the log. It does not help with a log whose key is not to be found, and never begins an empty log. |
| `--new` | Start an empty log, for one start, where cut0 would ask about the one that was there before: the data folder was moved away, or the clone was moved and its data was not. |
| `--verify-full` | Bypass the signed startup checkpoint and run full hash-chain verification and view rebuilds on startup, refreshing the checkpoint on clean close. |
| `--backups <dir>` | Folder for nightly backups, `backups/` in the data folder by default. |
| `--qos tier\|background\|utility\|off` | QoS of ffmpeg and the footage reader. `tier`, the default, runs proxies at utility and analysis at background, with the look at the pictures of new footage only niced. What the owner is looking at (first frames, the owner's previews) runs unclamped and not niced. |
| `--remux-hevc` | Copy HEVC video into an MP4 instead of encoding an H.264 proxy, for files that need no other change. Off by default. |
| `--claude-projects <dir>` | Where Claude Code keeps session transcripts, `~/.claude/projects` by default. |
| `--claude-skip <dir>` | A working folder whose Claude Code sessions are never read. |
| `--agent <program>` | The program that runs Ask and Agent requests, and that the stills of clips go through where you let them leave and there is no `ANTHROPIC_API_KEY`. `claude` by default; a run can cost money ([up to its limit](runs.md#the-money-limit-of-a-run)), and cut0 says at its start which program it uses. With the data folder in a temp folder, or started by a test, there is no default: no run starts and no still leaves until a program is named here. |
| `--agent-model <name>` | The model it runs with. |
| `--max-runs <n>` | How many runs may go at the same time, 1 by default and 32 at most. A batch that asks for several at once gets up to 4 without this option, and up to this number with it. |
| `--separate <dir>` | The local model that splits sound into speech, music and effects for `listen`: a folder holding `.venv/bin/python`, the model code in `code/` and `weights/checkpoint-multi.ckpt`. Without it, `listen` is refused. |
| `--separate-device mps\|cpu` | Where the model runs, `mps` (the Mac's GPU) by default. |

The key for runs of projects whose `run.route` is `"fireworks"` is best kept in the file
`fireworks.key` in the key folder, mode 600. `CUT0_FIREWORKS_KEY` in the daemon's environment wins
over the file; the daemon removes it from its environment once read, but the process listing shows
it for as long as the daemon runs ([Runs](runs.md#route)).

`CUT0_CHOOSER=0` in the daemon's environment keeps it from opening the Mac's own window for choosing a
folder; the board then takes the folder's full path in a field. Nor is Finder opened for a held clip, nor a
window that asks whether a browser may sign in: the page then shows the line that prints a one-time link.
It is for a cut0 whose board is read on another screen than its Mac's. With the data folder in a temp
folder, in the example film, or started by a test, no window opens either.

`zsh scripts/dev.zsh start | stop | status` starts, stops or checks a daemon on port 4756 (or
`CUT0_PORT`) with data in `../cut0-data` (or `CUT0_DATA`) and its log in `daemon.log` there.
Extra arguments to `start` go to `cut0 serve`. In a terminal, `start` also prints the one-time link
that opens the board; into a file or a pipe it does not, as that link signs in as the owner.

## demo

```sh
cut0 demo [--port <n>] [--data <dir>] [--keys <dir>] [--board <dir>] [--cache <dir>] [--no-serve]
```

Creates a synthetic film (generated with `ffmpeg` test patterns and tones, zero real footage) in a
fresh data folder. It never looks in your Claude Code chats: it has an empty folder of its own for
them. The film has ordered scenes, scene roles, Final Cut project versions and agent versions
carrying one-line directions and craft steps, threads spanning scenes, one completed Agent run
(with a sub-agent, craft concepts, exact film ranges and two versions to choose from), and one
Agent run actively working. Prints the board link (into a file or a pipe, the command that shows it) and
serves until interrupted; `--no-serve` builds
the demo and stops cleanly. `--cache <dir>` (or `CUT0_EXTRACT_CACHE`) reuses the built
footage reader across repeated fresh demo runs without building it again. Without `--port` it takes the first free
port from 4810 on. Refuses a port that is taken, cut0's own default port (`4756`), and existing
non-empty `--data`, `<data>-keys` (or `--keys`) or `<data>-footage` folders, with exit code 2.

## doctor

```sh
cut0 doctor [--data <dir>] [--keys <dir>] [--port 4756] [--cache <dir>] [--separate <dir>] [--separate-device mps|cpu] [--agent <program>] [--claude-projects <dir>] [--backups <dir>] [--agents <dir>] [--json]
```

Lists what this Mac has and lacks for cut0, each with the step that fixes it. It needs no daemon,
changes nothing and fetches nothing. The options mean what they mean for `serve`: give it the ones
you start cut0 with. `--agents` means what it means for `service`. Exit code 0 when nothing stops
cut0 from starting, 1 when something does, 2 for an option it does not know or cannot use. See [Check what this Mac needs](../how-to/check-your-mac.md).

cut0 keeps what it worked out of a film in memory and brings it up to date as the log goes on. Once a day,
first ten minutes after its start, it compares that with a full read of the log. What is not the same it
empties and reads anew. The list says when this was done last and what was found, which is kept in
`kept.json` in the data folder.

When tasks of ingest failed for a tool that is there now, the list ends with "To try again": how many,
in which project, and the command that queues them. It is only said; nothing is started.

`--json` prints `{ok, line, stops, counts, data, keys, port, checks, again?}`:

- `ok`: whether nothing stops the start; `stops`: the ids of the checks that do.
- `counts`: how many checks are `ready`, `missing` and `not_needed`.
- `data`, `keys`, `port`: the folders and the port that were looked at. `keys` and `port` are left
  out on a Node that is too old, where only Node is checked and `skipped` says so.
- `checks`: each with `id`, `name`, `feature` (null for what cut0 needs to start), `required`,
  `state` (`ready`, `missing` or `not_needed`), `line`, and `fix` (null when ready). The port's
  check also has `found` (`free`, `cut0` or `other`). `timed_out` is true on a check that ran out of
  time. A need of ingest that is missing has `say`, the few words a failed step gives as its reason.
- `again`: only when there is something to try again: `{project, need, steps, folders, line, fix}`
  for each project and need.

The signed-in owner reads the same list from a running daemon: `GET /api/board/doctor`
([HTTP API](http-api.md)).

## service

```sh
cut0 service install [--data <dir>] [--port <n>] [the options of serve]
cut0 service uninstall
cut0 service status [--port 4756] [--json]
```

Installs cut0 as a launch agent of yours, so it starts at login and starts again if it crashes. See
[Start cut0 at login](../how-to/start-at-login.md).

`install` first checks all that cut0 needs to start with these options, and that no other cut0 has
the data folder. Then it writes one file, `cut0.daemon.plist`, asks launchd to load it, and waits
until that cut0 has the data folder and answers on its port. When it does not come up, the earlier
file is put back and loaded again, or the new one is taken away when there was none.

Installed again, it keeps every option that is not named. The data folder changes only with
`--data`; when the installed service has its own `--keys` or `--backups`, name those with it. A
first install uses port 4756 and the data folder `scripts/dev.zsh` uses.

The file runs `node
bin/cut0.mjs serve` with the port, the data folder and the options given, all as absolute paths, at
nice 10 and with umask 077 as `scripts/dev.zsh` does, and its output goes to `daemon.log` in the
data folder. A `node` from Homebrew is named by the link that stays across its upgrades. Of the
environment the file holds a `PATH` made of the folders `node`, the tools cut0 calls and the
`--agent` program were found in, in the order your shell has them, and the system's own; and
`CUT0_PYTHON`, `CUT0_EXTRACT_CACHE` and `CLAUDE_CONFIG_DIR` when they are set. It never holds a key
or a token. `--accept-log` and `--verify-full` are refused.

`uninstall` stops cut0 and removes that file, and only when cut0 wrote it. `status` says whether it
is installed, loaded and running, whether its cut0 answers, and when it does not run, why; `--json`
prints `{installed, file, foreign, loaded, running, pid, gone, port, data, answering, reason}`.
`foreign` means a file of that name cut0 did not write, `gone` is the program it starts that is no
longer there, or null, `answering` is true only for a cut0 that has this data folder, and `reason`
is why it does not run, or null.

| Option | Meaning |
| --- | --- |
| `--agents <dir>` | The folder the file goes in, `~/Library/LaunchAgents` by default. |
| `--loader <program>` | The program that loads it, called as `launchctl` is, `/bin/launchctl` by default. |

Exit codes: 0 done, 2 refused with nothing changed, 1 when the new cut0 did not come up, or launchd
did not let the old one go. The lines then say what is installed now.

## listen-check

```sh
cut0 listen-check --url <page> [--start <s>] [--seconds 10] [--browser default|<bundle id>] [--separate <dir>] [--separate-device mps|cpu]
cut0 listen-check --app <bundle id> | --pid <pid> [--seconds 10] [--separate <dir>]
```

Listens once on this Mac, without the daemon, and prints the numbers: first sound, the music's
settled level, each time it enters and its rise, speech against music, and integrated loudness.
With `--url`, cut0 plays the public page in its own player, or where it does not play there in a
headless Chrome of its own; with `--browser`, in your default browser or the browser named, as in
[When a page plays in neither](../how-to/listen-to-a-clip.md#when-a-page-plays-in-neither); the
browser is one of Safari (`com.apple.Safari`), Google Chrome (`com.google.Chrome`), Firefox
(`org.mozilla.firefox`), Microsoft Edge (`com.microsoft.edgemac`), Brave (`com.brave.Browser`) and Arc
(`company.thebrowser.Browser`), never any other app. With `--app` or `--pid`, it taps that app or
process: never Final Cut Pro, a call or meeting app (FaceTime, Zoom, Teams, Slack, Discord, Webex,
Skype, WhatsApp, Telegram, Signal, Messages) or a web app installed from a browser, and an app that
is not installed, not running or one of those gets the same answer.

`listen-check` is the owner's own command: it asks for no yes and is outside the consent of the
`listen` tool. Anyone who can run commands as the owner can run it, an agent with a shell included. Without `--separate`, only the mix is measured. The first run asks macOS for
System Audio Recording for the app that runs it. Nothing is kept. See
[Listen to a clip](../how-to/listen-to-a-clip.md).

## board-link

```sh
cut0 board-link [--data <dir>] [--keys <dir>]
```

Prints the current unused one-time link that opens the board. The link signs in whoever opens it, so it is
printed to a terminal only, as `serve` prints it: into a file or a pipe the command says "Run this yourself
in Terminal: it signs you in." and prints no link (exit code 2). When cut0 is not running it prints no
link, as the last one opens nothing, and says how to start it (exit code 1).

## restore

```sh
cut0 restore [<backup>] [--data <dir>] [--keys <dir>] [--backups <dir>] [--replace]
```

Puts a backup in the place of the database, with no daemon running. `<backup>` is a name in the
backups folder (`--backups`, by default `backups/` in the data folder) or a path. Without one it
lists the backups. It checks the backup first, keeps the database it replaces as
`cut0.db.replaced-<time>` beside the new one, sets the log head in the key folder to the backup's
end, and copies the key folder into its place when it finds it elsewhere on this Mac.

No cut0 can start on the data folder until the command has ended. It exits with 2 and changes nothing
when a cut0 uses the data folder, when the backup is damaged or
was changed, and, without `--replace`, when the database there holds anything the backup does not.
See [Back up and restore](../how-to/back-up-and-restore.md#restore-a-backup).

## lost-key

```sh
cut0 lost-key [--data <dir>] [--keys <dir>] [--start-new-chain]
```

Reads the whole log with every key it can find, with no daemon, and says which events are proven.
Without `--start-new-chain` it changes nothing and exits 0 when the key is not lost, 2 otherwise.
With it, and only when no key fits, it makes a new key and begins a new chain. It refuses while a
cut0 uses the data folder, when the key is in another folder, and when the log was changed. No cut0
can start on the data folder until the command has ended. See
[When the key of the log is lost](../how-to/lost-key.md).

## passkeys verify

```sh
cut0 passkeys verify [--data <dir>] [--pin "<fingerprint>"]...
```

Checks every owner event against the passkeys in the log, and with pins, each passkey against a
fingerprint kept at enrolment. Reads the database only. See
[Enrol and manage passkeys](../how-to/passkeys.md#verify-the-log-later).

## token

```sh
cut0 token mint --lane <name> [--scopes read,propose,post,export] [--model <name>] [--role <job>] [--title <work>] [--goal <team goal>] [--project <id> [--scene <scene> | --thread <thread>]]
cut0 token revoke --lane <name>
```

See [Connect an agent](../how-to/connect-an-agent.md).

## use

```sh
cut0 use [<folder>] [--footage <dir>]... [--project <id>] [--title <name>] [--wait] [--again] [--json]
```

What an agent runs when the person says "use cut0", in the folder they work in (or `<folder>`). It looks
at the folder: which folders hold footage, how many clips and how long, and whether versions are saved
there. Then it puts one question to the person and prints the line with the page that asks it. `--footage`
names a folder elsewhere that the chat uses clips from. Nothing is on, and the daemon reads nothing in the
folder, before the person's press on that page; no option of this command takes its place. Once they have
pressed Connect Claude, a chat of Claude Code that runs this in its own folder is connected at once instead,
its film shows on the page that is open, or opens on their screen, and only what [is not its own](../explanation/security.md#claude-connected-once)
is asked.

Run again it says how things stand: the same question while it waits, how to work with cut0 once it is on,
or that the person said no. Run by the chat of Claude Code that is connected there, it also shows the film
on the page of cut0 that is open, or opens one where none is, for one chat not again within ten minutes. `--wait` stays until they have answered. `--again` asks once more after a no,
for when the person asks for it. Footage they took out of the film again counts as a no. Takes the lead's token. When cut0 is not running it says the line that
starts it and ends with 1.

See [Tell the agent to use cut0](../how-to/connect-an-agent.md#tell-the-agent-to-use-cut0).

### What counts as footage

A folder an agent works in fills with what it makes. `use` reads names, sizes, lengths and what a file says
about the camera it came from, and asks for none of these, at any depth:

- folders called as output, such as `renders`, `old exports`, `out-v6`, `contact-sheets` or `voice takes`, and
  files such as `quay-preview.mp4` or `opening-v3.mov`;
- what a version file in the folder names as its preview or its rendered pieces, and a movie beside it that no
  shot uses and no camera is named in;
- numbered pictures of one size that name no camera (the frames of an animation, or taken out of a movie).
  Photographs are numbered too, and say what took them;
- where versions are saved, anything else that no version uses and that does not say where it came from: movies
  that ffmpeg wrote, pictures and sounds without a camera or recorder in them. Clips beside one that a version
  uses count as footage, also converted ones.

Where footage and output lie in one folder, the page names what is left out, and reading the folder in
leaves it out. A film that has footage already is not asked about more that was only found by looking: the
agent names it with `--footage`, or a version uses a clip of it that the film does not have and ffmpeg did
not write. While a film has none, the command also names to the agent what it left out. A folder named with
`--footage` is asked for as it is, but for folders and files in it that are called as output.

## call

```sh
cut0 call                                           # the tools there are
cut0 call <tool> --about                            # what one takes
cut0 call <tool> '<json>' [--lane <chat>]           # run one
cut0 call <tool> --file <args.json>
```

One of cut0's MCP tools from the command line, as the chat that is on in this folder: for a chat that has
no MCP server of cut0's, such as one turned on a moment ago with `use`. The chat is the one connected in
this folder or the nearest one above it; `--lane` names another that is kept. The key is the chat's own,
read from the key folder and never printed, so a call can do what that chat may do and no more. It prints
the tool's answer as JSON.

## mcp

```sh
cut0 mcp [--lane <chat>] [--keys <dir>]
```

cut0's tools for one chat over its standard input and output (MCP over stdio). Claude Code runs it from a
chat's settings and keeps it running; nobody runs it by hand. It passes each message on to the cut0 of the
key folder, holds nothing else, and goes on when cut0 stops and starts again: [what the agent is told
meanwhile](../how-to/connect-an-agent.md#a-chat-that-lost-cut0). Without `--lane` it is for the chat
connected in this folder or the nearest one above it. The key is the chat's own, kept while its hooks are on.

## connect

```sh
cut0 connect --lane <name> [--scopes ...] [--model <name>] [--role <job>] [--title <work>] [--goal <team goal>] [--project <id> [--scene <scene> | --thread <thread>]] [--json]
```

Mints the lane's token as `token mint` does, then prints one `claude mcp add` line to paste into a
terminal in the agent chat's folder. The line adds cut0's MCP server to Claude Code's own settings
for that folder (local scope), with the token as its bearer header; nothing is written into the
folder. Behind it stands `cut0 hooks add --tools` (below), which asks before it changes anything, and with a
yes puts `cut0 mcp` (above) in the place of the address and the token. `--json` prints the
`.mcp.json` entry instead, for other MCP clients. Without `--project` the chat hears of all films, which is said in
the line "Hears of: All films" (on standard error with `--json`); where there is one film alone, it is connected to that one. The token is printed once and kept nowhere, until you
turn the chat's hooks on. Lead only.

## disconnect

```sh
cut0 disconnect --lane <name>
```

Revokes the lane's token, and the lanes minted under it, as `token revoke` does, then prints the
`claude mcp remove` line to paste in the same folder, with `cut0 hooks remove` behind it when the chat's
hooks are on. Lead only.

## hooks

```sh
cut0 hooks show <chat>                              # print the lines, change nothing
cut0 hooks add <chat> [--folder <dir>] [--yes]      # show them, ask, put them in
cut0 hooks add <chat> --tools                       # and its tools through cut0's own program
cut0 hooks remove [<chat>] [--folder <dir>]         # take them out again
```

The lines that let a Claude Code chat [hear cut0 by itself](../how-to/agents-hear-by-themselves.md), in
`.claude/settings.local.json` of the project in this folder or `--folder`. `add` keeps everything else in
the file, takes the place of another chat's lines, and refuses a file it could not write back as it
was, a link, and the home folder. With no terminal to ask in, it needs `--yes`. `remove` with no name
takes out whichever are there, and the chat's key goes with the last of them, so `cut0 mcp` has none either.
Add takes the lead's token.

With `--tools` the same yes also runs `claude mcp remove` and `claude mcp add` in this folder, shown before:
Claude Code then starts `cut0 mcp` (above) for the chat and no longer holds the address or the key. Run it
where the chat was connected. When Claude Code does not take it, the line to run by hand is printed, and it
ends with 1.

`cut0 hook <chat> [--wait] [--again]` is what those lines run: it reads what Claude Code says on its
standard input and never fails.

## backup

```sh
cut0 backup
```

A backup of the database now. Lead only.

## import-board

```sh
cut0 import-board --project <id> [--from http://127.0.0.1:4747]
```

Decisions, answers and media of an earlier board, read with GET only. Lead only.

## import-fcp

```sh
cut0 import-fcp --project <id> [--library <name>] [--backups-root <dir>] | --bundle <x.fcpbundle> | --copy <dir>
cut0 import-fcp --project <id> [--library <name>] [--backups-root <dir>] --watch [--off]
```

A Final Cut library, from its newest finished backup by default. `--watch` reads it again after
each new finished backup. Lead only.

## ingest

```sh
cut0 ingest --project <id> --folder <dir> [--title <text>] [--reference] [--skip a,b] [--derived]
cut0 ingest --project <id> --retry-failed [all | <cause>]
```

Looks through the folder, adds it, waits up to a minute for its scan and says how many files the
project holds. A folder with nothing cut0 reads in it, or one that cannot be opened, is refused before
anything is made; exit code 2 too when none of its files could be read. `--json` prints the daemon's
reply at once, without waiting. Lead only. The owner adds a folder from the board with the
`ingest` owner action, which starts the same ingest.

It reads a folder in for the person who runs it at a terminal, and for a key given with `--token` or
`CUT0_LANE_TOKEN`. Run without either, as an agent runs it, it reads nothing in: it asks the person on
[the same page](board.md#turning-cut0-on-for-a-folder) as `cut0 use --footage <dir>`, prints the line to
say to them and how to wait for the answer, and a film that is new is made by the yes. A folder the film
has already is read again as always. `--skip`, `--reference` and `--derived` are then refused: the page
does not ask about them.

`--retry-failed` queues what failed again: alone, the jobs whose cause is put right or that this
version handles; with `all`, every failed job; with a cause (`ffmpeg`, `closed`, `damaged`: the `why`
of `ingest.failures` in the status), only those. No finished job runs again. See
[Ingest footage](../how-to/ingest-footage.md#see-what-failed-and-why).

## status

```sh
cut0 status [--project <id>]
```

Reads `cut0://project/<id>`, or `cut0://projects` without a project.

## find

```sh
cut0 find <words> [--project <id>] [--type <type>] [--phrasing <text>]... [--scene <scene>] [--topics song,pace]
```

The `find` tool. `--type` is one of `asset`, `claim`, `observation`, `post`, `owner_words`,
`decision`, `precedent`, `branch`, `concept`, `step` and `guide`. Each `--phrasing` is one more way
to ask the same question; their union is searched, and with `--project` the shots that fit come first. `--scene` is a scene's id or key from
`cut0://story/<project>`; a `--part` from before scenes is refused with the fix to send `--scene`.

## brief

```sh
cut0 brief --project <id> [--scene <scene>] [--topics song,pace]
```

The `brief` tool: the standing precedents and the rest of what a lane needs for a scene, or for its
work when it names none. A `--part` is refused, as for `find`.

Without a project, scene or topics, for an agent's program at the start of a session:

```sh
cut0 brief --session <id> [--helper <id>] [--lane <chat>]
```

The short brief of [a chat that hears by itself](../how-to/agents-hear-by-themselves.md), at most 320
words. `--helper` alone prints the part a helper needs. `--lane` names a chat whose hooks are on, in the
place of its token.

## check

```sh
cut0 check <version file | version id> [--lane <chat>]
cut0 check --at step|end --session <id> [--helper <id>] [<file> ...]
```

What is wrong with a version: the rule and the time it is broken at, a kept shot that is gone, a locked
part that changed, no preview movie, and the form to give a reason in where the version or a shot has none. The first form says everything, as often as it
is asked. The second is for an agent's program, after a step and at the end of a turn: only what this
session was not told, of the files named and of what it saved, and nothing when nothing is wrong.

## read

```sh
cut0 read <cut0:// address>
```

## md

```sh
cut0 md --project <id> --out <dir>
```

Writes the brief, precedents, decisions, bible and glossary as read-only Markdown files (mode 444),
each replaced whole on every run. They are views: edits to them change nothing in cut0.

## propose, post, inbox, checkpoint, resume

```sh
cut0 propose --project <id> --file <claims.json>     # a JSON list of claims
cut0 post --file <post.json>                         # board_post
cut0 inbox [--session <id>] [--helper <id>]          # what the owner decided since it last heard, or nothing
cut0 inbox --after <n> | --json                      # board_inbox
cut0 checkpoint [--done <text>] [--next <text>] [--cursor <n>]
cut0 resume                                          # lane_resume
```

## withdraw

```sh
cut0 withdraw <question>... --project <id> --why <text>     # d12, or p7 for one on the board
```

Takes back questions nobody needs to answer any more: they stop waiting for the owner, and the log keeps
them with the reason. All of them or none. Each one takes back only its own: the lead those the lead
asked, with those an import brought; a chat, with its token, those of the chat. One the owner has
answered stands. It is the `withdraw` list of [`propose`](mcp.md#tools).

## export

```sh
cut0 export --project <id> --name <name> --ranges <id or address>,... [--rate 25]
```

The `export_fcpxml` tool.

## relay

```sh
cut0 relay --post <id> --text "<the owner's words>" [--option <id>] [--chat-time <iso time>]
```

The lead relays the owner's words from a chat. They are labelled relayed, and a relayed answer
stays open on the board until the owner confirms it.

## scripts/learning-eval.mjs

```sh
node scripts/learning-eval.mjs --data <dir> | --db <cut0.db> [--project <id>] [--k 3] [--window 10] [--kinds pick,rule,note] [--json]
```

Replays the owner's decisions in time order and reports how often earlier precedents would have
found and agreed with each one. Reads the database only.

## scripts/music-eval.mjs

```sh
node scripts/music-eval.mjs [--set core|stress|stress-2|all] [--rate 44100] [--channels 1|2] [--cases <names>] [--json]
```

Scores the music analysis on synthetic songs with known beats, downbeats, tempo, sections, stops,
lifts and drops, as ingest runs it: beat F-measure at 70 ms and continuity (CMLt, AMLt) as mir_eval
defines them, tempo accuracy 1 and 2, downbeat F-measure, section hit rates at 0.5 s and 3 s, and
marks within 0.5 s, and the mean signed beat error. The core cases are the ones the analysis was
designed on; the stress and stress-2 cases are harder ones that show where it fails. Both sets were
held out while it was designed and have been used to check changes to it, so neither is held out.
Builds the Swift tool into `cut0-bin` in the system's
temporary folder, kept and used again while its source is the same; writes the songs to a temporary
folder, deleted after.
