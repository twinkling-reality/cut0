# Back up and restore

A backup is a copy of cut0's database: the event log, with every project, decision and measurement
in it, and the tables built from it. It does not hold:

- proxies, posters, previews, exports and the copies of Final Cut libraries, which are files in the
  data folder;
- your footage, which cut0 never copies;
- the lead token, which cut0 makes anew;
- the key folder, which is kept away from the log on purpose. See
  [Keep the key folder too](#keep-the-key-folder-too).

## Nightly backups

At 3:00 local time, when the log has new events, the daemon copies the database into `backups/` in
the data folder (mode 600). The newest seven are kept. When the Mac was asleep or cut0 was not
running at 3:00, it makes up for that night as soon as it can.

`node bin/cut0.mjs doctor` says when the newest backup was made, where it is, and how many events
were written since.

## Keep them on another disk

Backups in the data folder do not survive the disk it is on. Start cut0 with a folder on another one:

```sh
node bin/cut0.mjs serve --data ../cut0-data --backups "/Volumes/Backups/cut0"
```

Give `service install` the same option if cut0 starts at login. `doctor` and `restore` remember the
folder. Give each data folder a backups folder of its own: the newest seven are kept per folder.

## Make a backup now

```sh
node bin/cut0.mjs backup --data ../cut0-data
```

This needs a running daemon and the lead's token, which the command reads from the data folder.

## Keep the key folder too

cut0 does not start on a log whose key is lost. A backup never holds the key, so copy the key folder
yourself, once, to somewhere other than this disk and away from the backups. `node bin/cut0.mjs
doctor` names it under "Key folder". The log key in it never changes; only a
[new chain](lost-key.md#start-a-new-chain) makes another one.

## Restore a backup

1. Stop cut0: `zsh scripts/dev.zsh stop`, or `node bin/cut0.mjs service uninstall` when it is
   installed to [start at login](start-at-login.md), which would start it again.
2. See which backups there are:

   ```sh
   node bin/cut0.mjs restore --data ../cut0-data
   ```

3. Put one back, by its name or its path:

   ```sh
   node bin/cut0.mjs restore cut0-20260102T020000Z-e1240.db --data ../cut0-data
   ```

4. Start cut0 as usual. The first start reads the whole log.

Before it changes anything, the command copies the backup beside the database and checks that SQLite
finds it whole and that its log is as cut0 wrote it. It refuses:

- while a cut0 is using the data folder;
- a backup that is damaged, or whose log was changed outside cut0;
- when the database that is there now holds anything the backup does not. It says how many events
  and from when. If you want the backup all the same, add `--replace`.

The database it replaces is kept beside the new one, as `cut0.db.replaced-<time>` with its two side
files, `-wal` and `-shm`. To go back to it, restore that file the same way. Delete the three when
you are sure.

What was written after the backup is not in it. That includes tokens you revoked since: they work
again until you revoke them again.

## Restore by hand


Use `cut0 restore`. Do not copy a backup over `cut0.db` yourself: while `cut0.db-wal` or
`cut0.db-shm` of the old database is still there, SQLite reads it into the new one and destroys it.

## On another Mac

See [Move cut0 to another Mac](move-to-a-new-mac.md).
