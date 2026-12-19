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
- `daemon.log`, when started with `scripts/dev.zsh` or as a [service](../how-to/start-at-login.md).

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
  uses it only when it is a regular file of the daemon's user that no one else can read (mode 600).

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
