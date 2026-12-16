# Command line

```sh
node bin/cut0.mjs <command> [options]
```

`npm start` runs `cut0 serve`. `node bin/cut0.mjs help` prints the usage.

Every command but `serve`, `demo`, `board-link` and `passkeys` talks to the daemon at `--api` (by default
`http://127.0.0.1:4756`, or `CUT0_API`) with the token in `CUT0_LANE_TOKEN` or `--token`.
`token`, `connect`, `disconnect`, `backup`, `import-board` and `import-fcp` use the lead's token from
`<data>/lead.token` when no token is given. `--data` defaults to `cut0-data` next to the
repository. `--json` prints the daemon's reply as JSON.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Done. |
| 2 | Refused: the message says what to fix. |
| 1 | The daemon could not be reached, or failed. |

## serve

Starts the daemon.

| Option | Meaning |
| --- | --- |
| `--port <n>` | Port, 4756 by default. |
| `--data <dir>` | Data folder. |
| `--keys <dir>` | Key folder; by default a folder under `~/Library/Application Support/cut0/`. |
| `--footage <dir>` | A folder whose media the board may post and serve. Repeat for more. |
| `--notes <dir>` | A folder of the owner's notes (Markdown or text). Repeat for more. When a precedent quotes a note, cut0 finds the quote's current line there. |
| `--board <dir>` | Serve the board page's files from this folder instead of `src/board`. A folder that is, holds or sits in cut0's data, key, footage or notes folders, or holds the home folder, is refused. |
| `--cache <dir>` | Shared build cache folder for the compiled Swift extractor (`CUT0_EXTRACT_CACHE` sets the same default). Reuses the cached binary across fresh data folders and skips recompiling with `swiftc`. |
| `--load-limit <n>` | One-minute load average above which ingest jobs and agents' preview renders wait. What the owner is looking at never waits. |
| `--accept-log` | Start even when the log does not match its chain or head, and say so in the log. |
| `--verify-full` | Bypass the signed startup checkpoint and run full hash-chain verification and view rebuilds on startup, refreshing the checkpoint on clean close. |
| `--backups <dir>` | Folder for nightly backups, `backups/` in the data folder by default. |
| `--qos tier\|background\|utility\|off` | QoS of ffmpeg and the extractor. `tier`, the default, runs proxies at utility and analysis at background. What the owner is looking at (first frames, the owner's previews) runs unclamped and not niced. |
| `--remux-hevc` | Copy HEVC video into an MP4 instead of encoding an H.264 proxy, for files that need no other change. Off by default. |
| `--claude-projects <dir>` | Where Claude Code keeps session transcripts, `~/.claude/projects` by default. |
| `--claude-skip <dir>` | A working folder whose Claude Code sessions are never read. |
| `--agent <program>` | The program that runs Ask and Agent requests, `claude` by default. |
| `--agent-model <name>` | The model it runs with. |
| `--separate <dir>` | The local model that splits sound into speech, music and effects for `listen`: a folder holding `.venv/bin/python`, the model code in `code/` and `weights/checkpoint-multi.ckpt`. Without it, `listen` is refused. |
| `--separate-device mps\|cpu` | Where the model runs, `mps` (the Mac's GPU) by default. |

The key for runs of projects whose `run.route` is `"fireworks"` is best kept in the file
`fireworks.key` in the key folder, mode 600. `CUT0_FIREWORKS_KEY` in the daemon's environment wins
over the file; the daemon removes it from its environment once read, but the process listing shows
it for as long as the daemon runs ([Runs](runs.md#route)).

`zsh scripts/dev.zsh start | stop | status` starts, stops or checks a daemon on port 4756 (or
`CUT0_PORT`) with data in `../cut0-data` (or `CUT0_DATA`) and its log in `daemon.log` there.
Extra arguments to `start` go to `cut0 serve`.

## demo

```sh
cut0 demo [--port 4810] [--data <dir>] [--keys <dir>] [--board <dir>] [--cache <dir>] [--no-serve]
```

Creates a synthetic film (generated with `ffmpeg` test patterns and tones, zero real footage) in a
fresh data folder with ordered scenes, scene roles, Final Cut project versions and agent versions
carrying one-line directions and craft steps, threads spanning scenes, one completed Agent run
(with a sub-agent, craft concepts, exact film ranges and two versions to choose from), and one
Agent run actively working. Prints the board link and serves until interrupted; `--no-serve` builds
the demo and stops cleanly. `--cache <dir>` (or `CUT0_EXTRACT_CACHE`) reuses the compiled Swift
extractor across repeated fresh demo runs without recompiling. Refuses reserved ports (`4756`,
`4777`, `4793`) and refuses existing non-empty `--data`, `<data>-keys` (or `--keys`) or
`<data>-footage` folders with exit code 2.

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

Prints the current unused one-time link that opens the board.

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

## connect

```sh
cut0 connect --lane <name> [--scopes ...] [--model <name>] [--role <job>] [--title <work>] [--goal <team goal>] [--project <id> [--scene <scene> | --thread <thread>]] [--json]
```

Mints the lane's token as `token mint` does, then prints one `claude mcp add` line to paste into a
terminal in the agent chat's folder. The line adds cut0's MCP server to Claude Code's own settings
for that folder (local scope), with the token as its bearer header; nothing is written into the
folder. `--json` prints the `.mcp.json` entry instead, for other MCP clients. The token is printed
once and kept nowhere. Lead only.

## disconnect

```sh
cut0 disconnect --lane <name>
```

Revokes the lane's token, and the lanes minted under it, as `token revoke` does, then prints the
`claude mcp remove` line to paste in the same folder. Lead only.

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
cut0 ingest --project <id> --retry-failed [all]
```

Lead only. See [Ingest footage](../how-to/ingest-footage.md).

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
to ask the same question; their union is searched. `--scene` is a scene's id or key from
`cut0://story/<project>`; a `--part` from before scenes is refused with the fix to send `--scene`.

## brief

```sh
cut0 brief --project <id> [--scene <scene>] [--topics song,pace]
```

The `brief` tool: the standing precedents and the rest of what a lane needs for a scene, or for its
work when it names none. A `--part` is refused, as for `find`.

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
cut0 inbox [--after <n>]                             # board_inbox
cut0 checkpoint [--done <text>] [--next <text>] [--cursor <n>]
cut0 resume                                          # lane_resume
```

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
