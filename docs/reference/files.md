# Data and key folders

## Data folder

`cut0 serve --data <dir>`, by default `cut0-data` next to the repository. The folder is created
with mode 700 and every file in it 600. It holds:

- `cut0.db`: the SQLite database (WAL), with the event log and the views built from it.
- `lead.token`: the lead's token, minted at first start.
- `chats.json`: when each lane was last heard from, and how many calls came with a token of it that has
  ended and when (mode 600, 500 lanes at the most, written at most every 5 seconds). No token.
- Proxies, posters, previews and exports.
- The Swift extractor, built from `native/cut0-extract.swift` at the first ingest.
- `fcp-copies/`: copies of Final Cut libraries that the connector reads.
- `backups/`: nightly backups, unless `--backups` names another folder.
- `cut0.db.replaced-<time>`, with its `-wal` and `-shm` files when it had them: a database that
  [`cut0 restore`](cli.md#restore) put a backup in the place of. cut0 never reads or deletes it.
- `daemon.log`, when started with `scripts/dev.zsh` or as a [service](../how-to/start-at-login.md).
  Past 10 MB it becomes `daemon.log.1` and begins again; `daemon.log.2` and `.3` are the ones before,
  and older ones go.

cut0 will not ingest a folder that holds its data folder or its key folder.

## Key folder

`cut0 serve --keys <dir>`, by default a folder under `~/Library/Application Support/cut0/`, one
per data folder. It is outside the data folder, mode 700, and holds, each mode 600:

- the log key, for the HMAC-SHA256 chain of the event log;
- the log head: the newest event's id and hash;
- `checkpoint.json`: an HMAC-authenticated startup checkpoint (mode 600, written atomically on clean close with `log.key`) binding the log head, schema version and hash, view commitment, database size and SHA-256 of `cut0.db`. Any mismatch, non-empty WAL, symlink, loose permissions or `--verify-full` falls back to full chain verification and view rebuild;
- the owner's session secret, made at the first start and kept, so a browser stays signed in across
  restarts;
- the board link, with its one-time code;
- the Fireworks key, `fireworks.key`, when the owner puts one there; cut0 only reads it, and
  uses it only when it is a regular file of the daemon's user that no one else can read (mode 600);
- `head.json.replaced-<time>`: the log head from before a restore;
- `data-folder.json`: where the data folder and the clone were at the last start, and which log it
  is. It holds no secret.

The folder is named after the data folder's path. A data folder that was moved has a new, empty one,
so at the start cut0 tries the other folders beside it until one holds the key that made this log,
copies the log key, the log head and the Fireworks key from it, and leaves the old folder as it is.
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

## What cut0 reads and never writes

- Source media in ingested folders and `--footage` folders: read only.
- Final Cut libraries: only copies are read, and nothing is written under `~/Movies`.
- `~/.claude/projects` (or `--claude-projects`): read only, links not followed, and only folders
  the owner turned on.
