# Data and key folders

## Data folder

`cut0 serve --data <dir>`, by default `cut0-data` next to the repository. The folder is created
with mode 700 and every file in it 600. It holds:

- `cut0.db`: the SQLite database (WAL), with the event log and the views built from it.
- `cut0.db-wal` and `cut0.db-shm`, while cut0 runs and after a crash: SQLite's own files, with the
  newest events. They belong to `cut0.db`; never move, copy or delete one without the others.
- `running.json`, while cut0 runs: its process, its port and, while it starts, what it is doing and
  how far it is (mode 600). It is removed at a stop. One left by a crash is not believed, and does not
  stop the next start.
- `lead.token`: the lead's token, minted at first start.
- `chats.json`: when each lane was last heard from, and how many calls came with a token of it that has
  ended and when (mode 600, 500 lanes at the most, written at most every 5 seconds). No token.
- `work-folders/state.json`, `claude-code/state.json` and `fcp-watch.json`: how far the folders, chats and
  Final Cut backups you follow were read (mode 600). Each carries a mark that the database holds too. One
  whose mark is not the database's, as after a restore, is not believed, and cut0 reads again. Each also
  carries a sum of itself, which shows when an earlier cut0, one without these marks, wrote it last.
- Proxies, posters, previews and exports.
- `without/`: the two short clips of each place where a technique was played with it and without it. What is deleted
  there is made again when it is asked for.
- `films/<project>/`: the [film files](../how-to/film-file.md) cut0 makes, unless you name another
  folder for them. `deliver/<project>/`: what it keeps to make the next one faster (parts it had to
  encode again, what it measured, the small parts of the phone copy) and `state.json`, how the film
  stands. Deleting `deliver/<project>/` loses no film: the next one is made from the start, and the
  parts you settled are asked about again.
- `places/`: a small copy of each place of a film the person liked or turned down, with its pictures on one sheet and what was measured in it
  ([why](../explanation/story-records.md#before-something-is-made)). Of a film that is there it is made again. Of one that was rendered anew since, the copy is
  all there is of that place. Those they liked stay. Of those turned down the oldest go when all of them take more than 2 GB.
- `soundprints/`: what the sound of each clip is known again by, once a made sound was looked into. Deleting it loses nothing: it
  is made again when it is needed.
- `version-movies/`: the movies cut0 made of versions of a part that had none, to play them on the Film page: 2 GB or 400
  of them at the most, the ones longest not looked at go first. Deleting it loses nothing: they are made again when asked for.
- The footage reader, built from `native/cut0-extract.swift` soon after the first start, and what it needs to hear voices better, from
  `native/cut0-voice.swift` at the first clip with sound.
- `heard/`: how loud the newest cuts are along their length, a small file for each of the last 60 that cut0 listened to,
  so that it need not again. Without the folder it listens once more. A cut that `cut0 kit send` made has this beside its
  lists, as `SOUND.json`, and `AS-BEFORE.json`: [what of it is as it was](change-a-cut.md#the-proof) in the cut before.
- `room.json`: how much was free on this Mac over the last days, and what of each film takes the room, as it was last counted. Without it cut0
  counts again ([why](../how-to/keep-cut0-small.md)).
- `fcp-copies/`: copies of Final Cut libraries that the connector reads.
- `backups/`: the [backups](../how-to/back-up-and-restore.md), unless `--backups` names another folder.
- `key-folder.json`: the key folder of the last start. cut0 says it to you when it finds no key, and never
  looks for a key because of it.
- `cut0.db.replaced-<time>`, with its `-wal` and `-shm` files when it had them: a database that
  [`cut0 restore`](cli.md#restore) put a backup in the place of. cut0 never reads or deletes it.
- `daemon.log`, when started with `scripts/dev.zsh` or as a [service](../how-to/start-at-login.md).
  Every line cut0 writes there starts with the time; what stands in from the edge belongs to the line
  above it. A line break or a character that shows nothing in a file's name is spelled out.
  Past 10 MB it becomes `daemon.log.1` and begins again; `daemon.log.2` and `.3` are the ones before,
  and older ones go.

cut0 will not ingest a folder that holds its data folder or its key folder.

### One cut0 at a time

A running cut0 holds its data folder with a lock that macOS keeps on the folder itself. A second one
on the same folder, under any name or on any port, changes nothing, says which one has it, and ends.
The lock goes when the process ends, also when it crashes or is killed, so nothing has to be cleaned
up. Where a disk has no such locks, cut0 locks a small file of its own in the folder, `lock.db`.

`cut0 restore`, `cut0 lost-key --start-new-chain`, `cut0 demo` and `cut0 service install` take the same
lock while they work, so no cut0 starts on the folder in the middle of them.

The key folder is locked in the same way. It keeps the head of one log, so it is for one data folder:
a cut0 on another data folder that names the same key folder is refused, also when the first one is
stopped, for as long as the first one is there
([A copy beside the first one](../how-to/lost-key.md#a-copy-beside-the-first-one)).

A cut0 from before this lock takes none. A newer one notices it when it starts, by the database the
older one has open, and leaves the folder to it. An older cut0 that is started while a newer one
runs is not stopped: each then refuses some of the other's writes, and the newer one says so. Update
every clone that uses the same data folder.

## Key folder

`cut0 serve --keys <dir>`, by default a folder under `~/Library/Application Support/cut0/`, one
per data folder. It is outside the data folder, mode 700, and holds, each mode 600:

- the log key, for the HMAC-SHA256 chain of the event log;
- the log head (`head.json`): the newest event's id and hash;
- `head.before.json`: the same, from at most 10 seconds before and flushed to the disk, for a Mac that crashes or loses its power. When `head.json` is there with nothing in it, the next start takes this one, checks the whole log against it and says so in the server log; events cut off between the two could not be told then. A `head.json` that is missing or says something else still stops the start;
- `checkpoint.json`: an HMAC-authenticated startup checkpoint (mode 600, written atomically on clean close with `log.key`) binding the log head, schema version and hash, view commitment, database size and SHA-256 of `cut0.db`. Any mismatch, non-empty WAL, symlink, loose permissions or `--verify-full` falls back to full chain verification and view rebuild;
- `as-left.json`: how macOS describes `cut0.db` and `cut0.db-wal` after cut0 last wrote to them (device, inode, size, and the times of the last write and the last change), with the log head and when this Mac was started, signed with `log.key`. It is kept for a log of 50,000 events or more, on a disk that keeps times to the nanosecond (APFS), while nothing but cut0 wrote to the database since all of it was checked. A start that finds the same files, unchanged, opens the board and [checks the whole log while it runs](../explanation/architecture.md); anything else falls back to checking it first;
- the owner's session secret, made at the first start and kept, so a browser stays signed in across
  restarts;
- the board link, with its one-time code;
- `signed-in.jsonl`: a line for each browser let in, with the time, the browser's name and how (`mac`, `link` or
  `passkey`);
- `running.json`, while cut0 runs, as in the data folder;
- `head.json.replaced-<time>`: the log head from before a restore;
- `data-folder.json`: where the data folder and the clone were at the last start, and which log it
  is. It holds no secret;
- `chats/`, mode 700: for each chat whose hooks are on, its token and the project folders that hold its
  lines ([a chat's key](../explanation/security.md#a-chats-key)).
- `this-mac/`, mode 700, only in a key folder kept elsewhere than under `~/Library/Application Support/cut0/`:
  the places of heavy work (below).

Beside the key folders, `~/Library/Application Support/cut0/this-mac/` (mode 700) is shared by every cut0 and
every `cut0 run` of this person. It holds `limits.json`, [the limits of this Mac](../how-to/limit-heavy-work.md)
as they were last set, with the folders of the film that has the first place, and a small file for each heavy job
that runs (`places/`) or waits (`line/`), with the job's process, short sums of the chat and the film it is for, and no
name of a file or film. `served/` has an empty file for each chat that had a place within a day, with the time of the last one. A job that crashed leaves its file behind; the next one that
looks for a place removes it. Nothing is lost when the folder is deleted while nothing runs: cut0 writes it again
when it starts.

The key folder is named after the data folder's path. A data folder that was moved has a new, empty one,
so at the start cut0 tries the other folders beside it until one holds the key that made this log,
copies the log key and the log head from it, and leaves the old folder as it is.
It then reads the whole log under that key, so a log that was changed is refused in its new place
too. The owner's session is not copied: `cut0 board-link` prints the link that opens the board
again. A key folder brought from elsewhere is found the same way once it is in
`~/Library/Application Support/cut0/`, under any name. cut0 never looks for a key in the data folder.

Any program that can read the key folder can act as the owner until a passkey is enrolled. See
[The owner, agents and privacy](../explanation/security.md#what-this-does-not-cover).

## The launch agent

`cut0 service install` writes one file outside these folders: `cut0.daemon.plist` in
`~/Library/LaunchAgents`, with paths and options and no key or token. `cut0 service uninstall`
removes it. Nothing else cut0 does writes there.

## What stands in a folder of yours

When you say yes to hearing a Claude Code chat, with `cut0 hooks add` or on the page of `cut0 use`, cut0 puts
its lines into `.claude/settings.local.json` of the folder the chat works in, beside what is there already.
`cut0 hooks remove` takes them out. For a chat in [another program](../how-to/connect-an-agent.md#in-another-program)
they go into the settings that program reads in the folder, and into `~/Library/Application Support/Claude` for Claude
Desktop, which reads none there; they go again as the chat is disconnected. It writes nothing else in a folder of yours.

## What Connect Claude writes

When you press Connect Claude, cut0 puts its lines into `~/.claude/settings.json`, beside what is there, and a
skill of its own into `~/.claude/skills/cut0`. From then on it writes no line in a project's folder. The lines
run `cut0-hear` in the key folder; `cut0` beside it is the command an agent runs. cut0 writes both again
whenever it starts, so that they go on after an update or a move. `chats/folders.list` there names the folders
of the chats that are connected. Disconnecting Claude in Settings, This Mac, takes the lines and the skill out.

## What cut0 reads and never writes

- Source media in ingested folders and `--footage` folders: read only.
- Final Cut libraries: only copies are read, and nothing is written under `~/Movies`.
- `~/.claude/projects` (or `--claude-projects`): read only, links not followed, and only folders
  the owner turned on.
