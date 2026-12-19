# Back up and restore

## Nightly backups

At 3:00 local time, when the log has new events, the daemon copies the database with
`VACUUM INTO` into `backups/` in the data folder (mode 600). The newest seven are kept.
`cut0 serve --backups <dir>` puts them in another folder.

## Make a backup now

```sh
node bin/cut0.mjs backup --data ../cut0-data
```

This needs the lead's token, which the command reads from the data folder.

## Restore a backup

1. Stop the daemon: `zsh scripts/dev.zsh stop`, or `node bin/cut0.mjs service uninstall` when it is
   installed to [start at login](start-at-login.md), which would start it again.
2. Put the backup in place of `cut0.db` in the data folder.
3. Start with `--accept-log`, since the log head kept in the key folder is newer than the backup:

   ```sh
   node bin/cut0.mjs serve --port 4756 --data ../cut0-data --accept-log
   ```

`--accept-log` starts the daemon even when the log does not match its chain or head, and says so
in its log.
