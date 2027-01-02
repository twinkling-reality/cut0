# Command line

```sh
node bin/cut0.mjs <command> [options]
```

`npm start` runs `cut0 serve`. `node bin/cut0.mjs help` prints the usage.

Every command but `run`, `serve`, `demo`, `doctor`, `service`, `board-link`, `restore`, `lost-key`, `passkeys` and
`listen-check` talks to a running cut0, with the token in `CUT0_LANE_TOKEN` or `--token`; with neither, as the chat
that works in the folder you are in, where `cut0 use` turned it on.
It goes to the one you name, and to no other: `--api <address>`, `--port <number>` for one on this Mac, or
`--data <dir>` for the one that runs on that data folder. When none runs there it says so and asks
nothing. With none of these it goes to `CUT0_API`, else to the port the cut0 of the usual data folder
last started on, else to `http://127.0.0.1:4756`.
`token`, `connect`, `disconnect`, `ingest`, `status`, `backup`, `withdraw`, `import-board` and
`import-fcp` use the lead's token from `<data>/lead.token` when no token is given. `--data` defaults to `cut0-data`
next to the repository, and `--keys` names its key folder when it is not the default one. `cut0 kit` finds the records
of a film by either of the two: `cut0 use` prints it with `--keys` where that is needed. `--json`
prints the daemon's reply as JSON.

The lead's token goes only to the cut0 it belongs to, on this Mac: before it is sent, what answers has to
show that it knows that token already ([how](http-api.md#the-question-before-the-leads-token)). A cut0
from before this version cannot, and the command says to stop it and start it again.

## Options

A value follows its option, or an `=`: `--data <dir>` and `--data=<dir>` are the same. Every command
refuses an option it does not know, with the nearest one it does, and an option without the value it
needs (an empty one is none), a value given to one that takes none, or a word too many. Nothing has been
done then. `--help` after a command prints how that one works, as `cut0 help <command>` does. `cut0 help` prints all of them.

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
`--data` is for a cut0 that was started with them. `cut0 run cut0 ...` runs one of cut0's own commands, by that word also where no program
of the name is on the `PATH`, and with the same `--keys`.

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
| `--load-limit <n>` | One-minute load average above which ingest jobs and agents' preview renders wait: by default the number of cores, at most 20. What the owner is looking at never waits. Without this option, the first steps of footage that was just added (its clips are found, copied small, looked at and listened to, and the beats of the songs are found) never wait for the load: two of each kind at a time go on, and one while the cores are all in use. The other steps go on behind them, two at a time in all, and one while the cores are all in use. |
| `--accept-log` | Start even when the log does not match its chain or head, and say so in the log. It does not help with a log whose key is not to be found, and never begins an empty log. |
| `--new` | Start an empty log, for one start, where cut0 would ask about the one that was there before: the data folder was moved away, or the clone was moved and its data was not. |
| `--verify-full` | Bypass the signed startup checkpoint, and what the key folder says of how the database was left, and run full hash-chain verification and view rebuilds before the board opens, refreshing the checkpoint on clean close. |
| `--backups <dir>` | Folder for nightly backups, `backups/` in the data folder by default. |
| `--qos tier\|background\|utility\|off` | QoS of ffmpeg and the footage reader. `tier`, the default, runs proxies at utility and analysis at background, with the first look at new footage, what else a first cut is made from, and what somebody asked for and waits for, only niced; over the load limit the small copies are too. What the owner is looking at (first frames, the owner's previews) runs unclamped and not niced. |
| `--remux-hevc` | Copy HEVC video into an MP4 instead of encoding an H.264 proxy, for files that need no other change. Off by default. |
| `--claude-projects <dir>` | Where Claude Code keeps session transcripts, `~/.claude/projects` by default. |
| `--claude-skip <dir>` | A working folder whose Claude Code sessions are never read. |
| `--agent <program>` | The program that runs Ask and Agent requests, and that the stills of clips go through where you let them leave and there is no `ANTHROPIC_API_KEY`. `claude` by default; a run can cost money ([up to its limit](runs.md#the-money-limit-of-a-run)), and cut0 says at its start which program it uses. With the data folder in a temp folder, or started by a test, there is no default: no run starts and no still leaves until a program is named here. |
| `--agent-model <name>` | The model it runs with. |
| `--max-runs <n>` | How many runs may go at the same time, 1 by default and 32 at most. A batch that asks for several at once gets up to 4 without this option, and up to this number with it. |
| `--separate <dir>` | The local model that splits sound into speech, music and effects for `listen`: a folder holding `.venv/bin/python`, the model code in `code/` and `weights/checkpoint-multi.ckpt`. Without it, `listen` is refused. |
| `--separate-device mps\|cpu` | Where the model runs, `mps` (the Mac's GPU) by default. |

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
`kept.json` in the data folder. When many films were opened and half of the memory this program may have
is in use, cut0 lets go of all it keeps there, says so in its log, and reads a film again when it is asked for.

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
cut0 use [<folder>] [--footage <dir>]... [--project <id>] [--title <name>] [--for <program>] [--lane <chat>] [--show] [--wait] [--again] [--json]
```

What an agent runs when the person says "use cut0", in the folder they work in (or `<folder>`). It looks
at the folder: which folders hold footage, how many clips and how long, and whether versions are saved
there. Then it puts one question to the person and prints the line with the page that asks it. `--footage`
names a folder elsewhere that the chat uses clips from. Where a chat is to be connected, or one that is asks for footage, the page also offers that it reads
what people say in the footage (`share.speech`); that is off there until the person turns it on. Nothing is on, and the daemon reads nothing in the
folder, before the person's press on that page; no option of this command takes its place. Once they have
pressed Connect Claude, a chat of Claude Code that runs this in its own folder is connected at once instead,
its film shows on the page that is open, or opens on their screen, and only what [is not its own](../explanation/security.md#claude-connected-once)
is asked.

Run again it says how things stand: the same question while it waits, how to work with cut0 once it is on,
or that the person said no. With the question it names the one command that comes next, [`cut0 kit begin`](#kit-begin). Run by the chat of Claude Code that is connected there, it also shows the film
on the page of cut0 that is open, or opens one where none is, for one chat not again within ten minutes. `--wait` stays until they have answered. `--again` asks once more after a no,
for when the person asks for it. Footage they took out of the film again counts as a no. Takes the lead's token. When cut0 is not running it says the line that
starts it and ends with 1.

Where several chats work in one folder, it answers for the one that asks: by the session the program names to the commands
it runs, or as `--lane` says. Where neither tells it and the chats are of one program, it names them and says that it cannot tell.

Which program the agent runs in is taken from what that program sets for the commands it runs, else from the
programs over this one. Where that says nothing, `CUT0_PROGRAM` or `--for` does: `claude-code`, `codex`, `gemini`,
`cursor`, `zed`, `antigravity` or `claude-desktop`. `--show` prints what a yes would write in the settings of that
program, file by file, and asks and writes nothing.

See [Tell the agent to use cut0](../how-to/connect-an-agent.md#tell-the-agent-to-use-cut0) and [In another
program](../how-to/connect-an-agent.md#in-another-program).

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

An edited photo called `FullSizeRender` is output only where the photo it was made from lies there too.

The question gives every kind of file by its number, and how many files of the folder are left out: made by an edit, a link to a
file elsewhere, in a folder with a dot in front of its name, or in iCloud and not downloaded. The same is said when all of the
footage was looked at, for the files that cut0 never took in.

Where footage and output lie in one folder, the page names what is left out, and reading the folder in
leaves it out. A film that has footage already is not asked about more that was only found by looking: the
agent names it with `--footage`, or a version uses a clip of it that the film does not have and ffmpeg did
not write. While a film has none, the command also names to the agent what it left out. A folder named with
`--footage` is asked for as it is, but for folders and files in it that are called as output.

## films

```sh
cut0 films [--json]
cut0 films propose '<changes>' | --file <changes.json> [--again] [--wait] [--json]
```

What an agent runs when the person is confused about their films, or something came into the wrong one. Alone it prints
every film: its id and title, how many clips it has, each folder of footage with its id, its clips and how far it is, the
chats connected to it, when it was last worked in and how many things wait for the person. Then the films that are off the
list, and what looks wrong: the same folder in two films, a film with no footage, a folder that is not on this Mac now, two
films with titles that are much alike. No path is in it, and nothing said, seen or written in a film.

`propose` puts up to 20 changes over any of the films to the person as one question, and prints the line with the page that
asks it. `<changes>` is a list in JSON:

| Change | What it does |
| --- | --- |
| `{"do": "rename", "film", "title"}` | Another title. |
| `{"do": "take_out", "film", "folder"}` | Takes a folder out of the film, as [`take_out`](owner-actions.md) does. |
| `{"do": "move", "film", "folder", "to"}` | The folder leaves one film and is in the other, with all that was found in it: nothing is analysed again. A clip a version of the first film uses stays there too. Labels and notes stay in the first film. |
| `{"do": "take_off", "film"}` | Takes a film off the list of films, with all it holds. |
| `{"do": "bring_back", "film"}` | Puts it on the list again. |

`film` and `to` are ids of films, `folder` the id the list gives (`f61`). What cannot be done is refused with the reason.
Nothing changes before the person's press, nothing is ever deleted, and one press undoes it. What they left out
or said no to is not asked again until `--again`, for when they ask for it. `--wait` stays until they have answered and
says what was done, and so does the same command run again after their yes. Takes the lead's token: a chat's key reads and asks for its own film alone. See [When something is in the
wrong film](../how-to/ingest-footage.md#when-something-is-in-the-wrong-film).

## kit begin

```sh
cut0 kit begin [<folder>] [--asked <file>] [--day "<yyyy-mm-dd> [<hh:mm>]"] [--wait] [--project <id>] [--json]
```

What an agent runs right after `cut0 use`: one command between the person's yes and a first cut. It waits up to a minute for
the yes and for the folder to be gone through (`--wait`: as long as it takes), and ends within two minutes, as long as the
shells of agents let a command run. Then it says on one page of less than 10 KB:

- what the film is about, its parts in order and its song, in one question, without what is in its plan and without a song they
  named: whether their message says the rest is for the agent to see. A plan that was proposed waits there for their yes, and a song
  of their plan that is not in the folder is asked for by its name;
- what only the person can allow, with the sentence to ask and the address where they turn it on, all at once;
- what they asked for. `--asked` takes their message as they wrote it (`-` for what is typed in) and keeps each wish of it in
  their own words, as `relay` does: a point of a list with the line over it, a paragraph, a sentence or two of a long one.
  A line that begins with `rule:` holds in every cut. The same message again keeps nothing twice;
- how well the footage is known, in the four marks of [How well footage is known](../explanation/media.md#how-well-footage-is-known);
- what was filmed in one go, a line for each happening, or for each day with what each is called where there are over a hundred, where there are more clips than fit, and how many of them nobody looked at yet, with the command for it ([`cut0 kit look`](#kit-look));
- each clip on a line: when, how long, who and what is seen, what happens at which second, what is said (once it is shared), the best
  seconds, and what is held back. Where they do not fit, less is said of each, and then they stand in groups by day and hour;
  `--day` gives the lines of one day, or from a time of that day on;
- the songs, with their bars, their biggest place, stops and end;
- what is still being read, and whether that is worth waiting for, by how much was finished in the last minutes;
- the command that lays and makes the first cut, with clips of this film in it, the parts they agreed to, and the song they want: the
  one they named last, or the one in the plan they agreed to. Where there is none, none is filled in.

It makes up to four pages of stills in `<folder>/frames/` (`all-1.jpg`), 1948 by 1880 dots at most: all clips in the order
they were filmed, each under its name and each still with its second. A page that stands is not made again. What the person
holds back is on none, and a page that shows it is taken away the next time.

It reads cut0's records itself, with the rights of an agent, and turns nothing on. Without the person's yes it says how to ask
for it, or that they said no.

## kit look

```sh
cut0 kit look <folder> [--pages 3] [--from <happening>] [--to <happening>] [--shares 4] [--project <id>] [--json]
cut0 kit look <folder> --happening <happening>[,<another>]
cut0 kit look <folder> --write <file>
cut0 kit look <folder> --clip <file name> [--from 12] [--to 24.5] [--stills 12] [--lift]
cut0 kit look <folder> --clip <file name>:5-14 --clip <another>:0-3 [--stills 12] [--lift]
cut0 kit look <folder> --file <video file> [--from 12] [--to 24.5] [--stills 12] [--lift]
```

The footage looked at once, so that every clip is found by what happens in it from then on
([Happenings](../explanation/happenings.md)). It makes pages of stills of the happenings nobody looked at yet, up to three at a
time, a row for each clip, and prints the form to fill in: a line for each happening, a line for each row. `--write` takes the
form back (`-` for what is typed in), writes all of it or nothing, says each fault with its line, and gives the next pages. It
begins by saying how much there is and about how many tokens that is: 400 clips are about 23 pages.

- `--shares 4` parts what is left into four shares for four agents, each with its own command. `--from` and `--to` are the first and the
  last happening of a share.
- `--happening` shows one that was looked at once more, as many of them as it is given; the newer line stands over the older one.
- `--clip` gives one clip closely instead, on one picture: stills from one second to another, 12 where nothing is said and up to 24, each with
  its second on it. The clip is named by its file name, with or without its ending, its number or its id. It is made from the small copy
  cut0 keeps of the clip: 12 stills of a 4K phone clip take about one second of the processor's time and 0.6 s in all, and
  only this clip and its copies are read of the film, however many clips it has.
- The stills are as large as they go on one page of 1948 by 1880 dots, in as many rows as that takes, and never larger than the clip
  itself: four wide ones are 972 by 546 each, twelve 644 by 362. The large ones are read from the copy that plays or from the clip.
- `--clip` can be given up to 24 times, each with its own seconds after its name. All of them go on one picture where they fit, each under
  its name, and else on several. One that cannot be shown is said, and the others are.
- `--file` shows any video file in the same way, also one of no film, and writes nothing of it down but the picture. Where the file is a
  clip cut0 has, under any name, or a cut whose lists cut0 can read (one that was sent, the newest preview, a finished film with its list
  beside it), what the person holds back is left out. Of any other file the answer says that cut0 cannot tell whether anything in it is held back.
- A still counts as very dark when half of it is darker than 40 of 255. The answer says how many there are. `--lift` makes the dark parts of
  those lighter and leaves the brightest as they are, and writes "Lifted" on each. The three colours of a dot are lifted by the same
  factor and none to its end, so that a picture in one strong colour keeps its colour and its shapes.
- One of more than 48 clips comes in parts of 48, each with a form of its own. Only the first part needs the line for the whole.
- Stop whenever you like: what is left is what has no words yet. Footage that comes later is all there is to look at then.
- The same form puts things right: `P2 = P1` (one person), `join hp.. hp..`, `part A4` (a new happening from row 4 on),
  `move A2 to hp..`, `take back A` or `take back A3`. What the person wrote or put together, an agent does not change.
- What is held back is on no page. Whether an agent looks at stills is the person's to say, and the page has the sentence to ask them.

## kit watched

```sh
cut0 kit watched [<folder>] <list> [<list>...] [--how "stills, 4 a second, no sound"] [--project <id>] [--json]
cut0 kit watched [<folder>]
```

Takes in, once, what agents wrote who watched the clips one after the other ([Watched by an agent](../explanation/happenings.md#watched-by-an-agent)).
A list is a text with a tab or a comma between its columns, and their names in the first line:

| Column | What it says |
|---|---|
| `id` or `file` | the clip: its id, the first six or more letters of it where only one clip has them, or the name of its file where only one clip has it |
| `start`, `end` | where the moment begins and is over, in seconds of the clip. A line without them says that nothing happens in the clip |
| `peak` | the second at which it is at its height |
| `what` | what happens, or, where nothing does, what the clip is |
| `why`, `kind`, `score`, `who`, `place` | why it matters, one word for what it is, how good it is as a number, who is in it and where |
| `set_up_by`, `pays_off`, or both in `setup_payoff` | what could come before it or after it |
| `first_second`, `last_second` | what is seen there: what a change from one place to another is built on |
| `against` | what speaks against it |

Only the clip and `what` have to be there. A list without names in its first line is read as the clip, its file and what it is, one line for each
clip in which nothing happens. Columns with other names are not read, and the answer names them.

- All of it is written down or nothing: where a line cannot be right (a second after the end of the clip, a peak outside of its moment, the same seconds twice in
  other words, a clip in which something happens and nothing does), the answer names each such line.
- The list is what counts. Handed over again under the same name, what stands in it stays, other words at the same seconds take the place of the old ones,
  and what is gone from it is taken back. What another list said stands.
- A clip that is there in several files counts once.
- A clip that cut0 has not got is left out and named. Of what the person holds back nothing is written down, and the answer says how many lines that were.
- `--how` says how they were watched, in a few words. Whoever reads the moments is told it.
- With no list it says how many of the videos an agent watched, and which ones none did.

The moments are then at `cut0://turns/<project>?by=agent`, in `cut0 find`, and on the page of `cut0 kit footage`.

## kit keep-out

```sh
cut0 kit keep-out [<folder>] <list> [<list>...] [--project <id>] [--json]
cut0 kit keep-out [<folder>]
```

Takes in, once, what is to stay out of the film ([What stays out of a film](../explanation/media.md#what-stays-out-of-a-film)). The list is a
text with a tab or a comma between its columns, and their names in the first line:

```text
clip              from   to   limit      why
IMG_0412                      never      somebody is asleep
lake-07.mp4       143.1       never      a letter one can read
a0123456789abcdef 0      5    ask first  they did not know of it
```

- `clip` is its id, the name of its file, or a name without an ending. That one counts for every clip that has it in the name of its file, so that a photo and
  the film beside it both stay out, and the answer names each of them.
- Without `from` and `to` it is the whole clip, and without `to` it goes to the end.
- `limit` is `never` or `ask first`. Where a clip is on the list with both, never counts.
- All of it is written down or nothing. A name that no clip has is said: nothing keeps that one out until the list is handed over again with the footage there.
- The list is what counts. Handed over again under the same name, what is gone from it may be used again.
- It says which of them the newest cut has, and when.
- With no list it says what stands on it, each with its reason.

## kit places

```sh
cut0 kit places [<folder>] <list> [<list>...] [--project <id>] [--json]
cut0 kit places [<folder>]
```

Takes in, once, which clips were filmed at which place, by the names the places have ([Places by name](../explanation/media.md#places-by-name)). The
list is a text with a tab or a comma between its columns, and their names in the first line:

```text
place        clip               from  to   also
Salt House   IMG_0412.MOV                  SH; the white house
Salt House   a0123456789abcdef  12    20
North Pier   lake-07.mp4
```

- `clip` is its id, the first six or more letters of it where only one clip has them, or the name of its file where only one clip has it.
- Without `from` and `to` it is the whole clip.
- `also` has the other names of that place, with `;` between them. One line of it is enough for all its clips. A name is one place's only.
- All of it is written down or nothing, and the answer names each line that cannot be right.
- The list is what counts. Handed over again under the same name, what is gone from it has no name any more.
- It says of each place how many clips were filmed in one go with them and have no name yet, and for how many more somebody wrote that they are there.
- With no list it says which places have a name.

## kit compare

```sh
cut0 kit compare [<folder>] --made <picture> --real <picture> [--real <picture>...] [--project <id>] [--json]
```

How far the colours and the light of a picture that was built lie outside of those of real pictures of the same thing ([Pictures that look made](../explanation/media.md#pictures-that-look-made)):

```sh
cut0 kit compare . --made renders/tree.mp4:8 --real IMG_0412.HEIC --real IMG_0413.HEIC --real lake-07.mp4:2.5
```

- A picture is a file, or, for `--real`, also a clip by its id or the name of its file. `:8` is its second 8. Without one it is the middle of a film.
- `@0.2,0.1,0.8,0.9` behind it is a part of it: left, top, right and bottom, in shares of its width and height. Name the thing itself where the pictures have other things round it.
- Two or three real ones say more than one: what lies among them is not told as other.
- What was filmed in HDR is measured in the ordinary colours it has in every film that is made of it.
- Of what the person holds back nothing is measured, and a file that only iCloud has is not fetched. Nothing is written down.

## kit stories

```sh
cut0 kit stories [<folder>] [<story> | chosen] [--project <id>] [--json]
```

What an agent reads before it offers [several ways to tell the film](../explanation/stories.md): what the person kept, turned
down, asked for and ruled, each with what happened it is about; what happened; what to ask of it; and how two or three
stories are offered. With a story, or `chosen`, that story as the lines `cut0 kit lay` reads, to put more shots into its parts.

`cut0 kit lay [<folder>] --story [<story>]` lays the story the person chose, or the one named: a part for each of its places,
with the best seconds and why it stands there. `--say "song <file>, 90 s"` gives it its song.

## kit room

```sh
cut0 kit room [<dir>] [--project <id>] [--json]
```

How full this Mac is, and what of the film in this folder takes the room: its footage, the movies of its cuts, and the working files, which are
all that was made on the way. Then the folders most of the working files are in, each with when the last file came in. It reads the folder as it
is now, 170,000 files in about ten seconds, and deletes nothing: cut0 does not know which of them are still needed.

A cut0 that runs notes every ten minutes how much is free, and goes through the films once a day, or once an hour while there is little. Out
of that it says in how many hours the disk is full at the pace of the last day, from six hours on. There is little room when that is less than a
day, when more came into the films in a day than is free, or with less than 10 GB. Then every answer of `cut0 kit` ends with it, the `brief`
of an agent has it as `little_room`, and the person reads "This Mac is almost full." in the top line.

## kit taste

```sh
cut0 kit taste [<id>] [--json]
```

What the person [keeps for all their films](../how-to/keep-and-lock.md#keep-something-you-like-for-all-your-films), each on a line: what makes
it work, their words, how it was made and its address. With the id of one, where its working file and its clip lie on this Mac, and whether they are still there.
A chat of another film is told of the file by its place in the film's folder alone, so this is how it opens it: a copy, in its own
folder. A clip the person keeps to themselves is not named.

With the id of a place of a film, as the tool `taste` gives it (`z12`, or `t12` of a word of theirs on it), where it plays: the movie and the seconds, the copy
cut0 keeps of that place alone, and its pictures on one sheet. Then what happens in it second by second, as an agent wrote it, and what cut0
[measured there](../explanation/story-records.md#before-something-is-made).

## kit shown

```sh
cut0 kit shown [<folder>] [--part <part>] [--idea <name>] [--answer liked|yes|partly|no] [--after <n>] [--like <id>] [--try <n>] [--chat <id>] [--project <id>] [--json]
```

Keeps every movie of this film that was sent to the person in this chat, with what they typed next, in `cut0.tries.json` in the film's folder. They see
them on the page [Ideas](board.md#the-ideas-page). Run it after something was sent, and again after they answered: it adds what is new, and
what stands there stays.

- It reads the chat where Claude Code keeps it on this Mac, and nothing else. `--chat` names an earlier one in which the film was made.
- `--idea` and `--part` say what the newest one tries. Tries of one idea have the same name. `--after` names the try it came out of, where that
  was another idea, and `--like` the place they like that it was built like. `--try` says these of an earlier one.
- `--answer` is how you read what they said: `liked`, they praised it; `yes`, they let it pass; `partly`, some of it; `no`, turned down. The page
  says that an agent read it so, and what they press there themselves holds.
- A movie of more than five minutes is a whole film and stands on the Film page. Here it is a try only by the seconds that are meant:
  `from_s` and `to_s` of that file in the list.
- The list can be changed by hand. What cut0 cannot read in it, or has no place for, is named, and until that is put right the page shows the
  rest and this command writes nothing into the file.
- What they typed after several movies, sent one right after another, stands at each of them. The answer names these: take it out of `said` of those
  it is not about. A message that is nothing but files is no answer.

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
the tool's answer as JSON. In a chat whose program runs no hooks of cut0's, what was decided since and what is wrong
with a version it saved follow on the standard error, once.

For `relay` it looks first whether the person typed those words in this chat, where the chat's own record is on this Mac
(Claude Code's): found, they are marked `verbatim`; not found and not marked, nothing is sent, and the nearest sentence
they did type is printed. The record is read here and goes nowhere.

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
the line "Hears Of: All Films" (on standard error with `--json`); where there is one film alone, it is connected to that one. The token is printed once and kept nowhere, until you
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

`remove` with a name also takes out the lines of a chat in [another program](../how-to/connect-an-agent.md#in-another-program).

`cut0 hook <chat> [--wait] [--again] [--as <program>]` is what those lines run: it reads what Claude Code, or
the program named, says on its standard input and never fails.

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
to ask the same question; their union is searched, and with `--project` the shots that fit come first. So it is with words alone: of a film they give shots, and the posts, plans and labels with those words after them. With `--type` they give records of that type. `--scene` is a scene's id or key from
`cut0://story/<project>`; a `--part` from before scenes is refused with the fix to send `--scene`.

## brief

```sh
cut0 brief --project <id> [--scene <scene>] [--topics song,pace]
```

The `brief` tool: the standing precedents and the rest of what a lane needs for a scene, or for its
work when it names none. A `--part` is refused, as for `find`.

Without a project, scene or topics, for an agent's program at the start of a session:

```sh
cut0 brief --session <id> [--helper <id>] [--lane <chat>] [--wait]
```

The short brief of [a chat that hears by itself](../how-to/agents-hear-by-themselves.md), at most 320
words, or one page on [where the film stands](../how-to/agents-hear-by-themselves.md#where-the-film-stands) once a cut was
sent. `--wait` gives a busy cut0 up to a minute, where it else has 3 seconds. `--helper` alone prints the part a helper needs. `--lane` names a chat whose hooks are on, in the
place of its token.

## check

```sh
cut0 check <version file | version id | name of a cut> [--lane <chat>]
cut0 check --at step|end --session <id> [--helper <id>] [--wait] [<file> ...]
```

What is wrong with a version: the rule and the time it is broken at, a kept shot that is gone, a locked
part that changed, no preview movie, and the form to give a reason in where the version or a shot has none. The first form says everything, as often as it
is asked. With the name of a whole cut that was sent (`cut0 check lake-v2`) it says where one song gives way to another, each place with its
seconds, what is to be put right first, and the address where the rest stands, and it waits as long as that takes. With the version that is the whole of a film
made outside cut0 what is to be put right first in the film stands before the rest. The second is for an agent's program, after a step and at the end of a turn: only what this
session was not told, of the files named and of what it saved, and nothing when nothing is wrong. A busy cut0 has 1.5 seconds,
or up to a minute with `--wait`. With `--at end`, no answer in that time is said on stderr, and the command still ends with 0.
Of a version the person turned down, and of an older one, the second form says nothing. The first says so before it says what is wrong
([what a chat is told](../how-to/agents-hear-by-themselves.md#what-the-chat-tells-you)). `--at end` also names finished films in the renders
folder that were never sent.

## read

```sh
cut0 read <cut0:// address> [--json]
```

Prints the line of what stands there, and with `--json` all of it. For `cut0://problems` what is to be put right first stands under the line, in full.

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

## scripts/fits-eval.mjs

```sh
node scripts/fits-eval.mjs --data <dir> [--aside <file>] [--project <id>] [--cut <name>] [--root <folder>] [--code <folder>] [--worlds 10] [--parts 4] [--memory 2200] [--kinds] [--others] [--today] [--no-hidden] [--seconds] [--signs] [--json <file>]
```

Measures how well what fits a place in a film agrees with the person who cut it: every shot of the newest cut is
gone in turn, what could stand there is asked for, and it is counted how often the shot they chose is among the first five, its
seconds with it, or another take of the same moment. Beside it stand plain ways of choosing (a guess, the clips filmed nearest in
time, the most used), the reads cut0 had before, and how much of a difference between two ways is luck. A second table hides only the in and
out of each shot. The data folder is never opened: a clone without anything that was said of a shot is asked. It prints numbers and
nothing of the film, so somebody can run it on a private film and pass on what it says. What came of a third of the shots, whole
scenes of them, goes only to the file `--aside` names. `--parts` processes ask side by side, each holding at most `--memory` MB, and
their numbers together are those of one. Every minute it says how many places are asked.

`--seconds` asks the second table alone: the clip is known, which of its seconds were taken is not. Each way stands beside a guess, several pieces beside as many
guesses spread evenly, and `fits` beside itself with nothing learned from the rest of the cut and beside the place alone, each difference over the
same shots and with its range. `--signs` says where the seconds that were taken stand in their clip by each single thing that is measured.

## scripts/seconds-eval

```sh
node scripts/seconds-eval/run.mjs --film <made film>,... --data <its data folder>,... [--project <id>,...] [--long 3] [--code <folder>] [--today] [--unfollowed] [--show <file>]
node scripts/seconds-eval/persons.mjs --data <data folder>,... [--reps 6] [--code <folder>]
```

The first measures [what happens when in a clip](../explanation/media.md#what-happens-when-in-a-clip) on footage drawn by a program: how many
of the things that happen are found within half a second, how many are told that do not happen, and how often a piece lies over the true one. The second has
made-up persons take seconds of the clips by one thing each, and by nothing, and says how much of it is learned from how many shots.

## scripts/music-eval.mjs

```sh
node scripts/music-eval.mjs [--set core|stress|stress-2|songs|all] [--rate 44100] [--channels 1|2] [--cases <names>] [--json]
```

Scores the music analysis on synthetic songs with known beats, downbeats, tempo, sections, stops,
lifts and drops, as ingest runs it: beat F-measure at 70 ms and continuity (CMLt, AMLt) as mir_eval
defines them, tempo accuracy 1 and 2, downbeat F-measure, section hit rates at 0.5 s and 3 s, and
marks within 0.5 s, and the mean signed beat error. The core cases are the ones the analysis was
designed on; the stress and stress-2 cases are harder ones that show where it fails. Both sets were
held out while it was designed and have been used to check changes to it, so neither is held out. The songs are ten
whole ones with one tempo each, of which a part counts as easily at twice or half of it.
Builds the Swift tool into `cut0-bin` in the system's
temporary folder, kept and used again while its source is the same; writes the songs to a temporary
folder, deleted after.

## scripts/song-cut-eval.mjs

```sh
node scripts/song-cut-eval.mjs --make <folder> [--only <style>] [--again <n>]
node scripts/song-cut-eval.mjs --teach [--with <folder>] [--save [<file>]] [--rows <file>] [--only <styles>] [--quick]
node scripts/song-cut-eval.mjs --joins <folder> [--aside|--all] [--rows <file>]
node scripts/song-cut-eval.mjs --prove <folder> [--only <names>] [--json <file>]
node scripts/song-cut-eval.mjs --songs <folder> [--aside|--all] [--how beat,bar,cut0,rows,laybar,lay] [--only <names>] [--length <s> [--big-at <s>]] [--keep <folder>] [--json <file>]
```

Measures the cutting of songs to a length (`src/song-cut.mjs`) with a program that is given the result alone and says where it
was joined (`src/song-cut-listener.mjs`): a click, sounds gone at once, a beat that comes late, a bar that begins elsewhere, a step in loudness,
music that never follows that music in the song. `--make` writes 44 songs in 22 styles of which every bar, chord and sung word is known, half of
them with the sampled instruments of the Mac. `--teach` teaches the listener on twelve kinds of joins made badly on purpose
and proves it on songs that nobody cut and on styles kept aside; `--with` adds the recordings of a folder, and proves it on each by a listener that
was not taught with that one. `--joins` listens to joins of every cost, to see that what is said of how likely
one is heard is so. `--prove` joins any recordings badly on purpose, ten ways six times each, and says how often the listener finds that, and
how often it takes the same places for joined where nobody cut. `--songs` asks for up to eleven lengths of each song, five of them with a big moment, and listens to each: as
an agent would cut it at the nearest beat (`beat`) or the nearest bar (`bar`), as cut0 does (`cut0`), as the rows of a list play it from the song itself
(`rows`), and as `cut0 kit lay` lies it under a film (`lay`; `laybar` is how it did before it looked for the same music: a whole number of bars taken out). The styles marked aside are left out unless `--aside` or `--all` is given. `--songs` takes a folder of any recordings too; of these only
what the listener finds and the lengths are measured. `--length` and `--big-at` ask for that one alone. The listener is
`scripts/song-cut-listener.json`, or the file at `--listener`. Four songs at a time (`--workers`).
