# Update cut0

1. Make a backup to go back to: `node bin/cut0.mjs backup`. cut0 never deletes one made this way.
2. Stop cut0: `zsh scripts/dev.zsh stop`. If it [starts at login](start-at-login.md), use
   `node bin/cut0.mjs service uninstall`, so that nothing starts it in the middle of the update.
3. In the clone, get the new version: `git pull`.
4. Start it as before: `zsh scripts/dev.zsh start`, or `node bin/cut0.mjs service install` with the
   options you gave it.

Stop it before the pull. While cut0 runs it reads the board's files and its own helpers from the
clone, and a pull under it would mix two versions.

## What happens to your data

The log stays as it is: no version of cut0 rewrites an event. The tables built from the log are built
again when the new version needs them to be, so the first start can take longer than usual: a few
seconds for a log of a few hundred thousand events. Proxies and posters stay. Tokens, the board's
passkeys and the key folder stay. The board link is a new one, as after every start.

## Go back to the earlier version

Once the newer version has written something the earlier one does not know, the earlier one does not
start on that log, and says which version wrote it:

```text
cut0 will not start: the log was written by a newer cut0, version 0.2.0, and this one is version 0.1.0. ...
```

It changes nothing. `--accept-log` does not get past it, since the earlier version would leave those
events out of everything it shows. Either update the clone again, or go back with the data too: put
back the backup from before the update with [`cut0 restore`](back-up-and-restore.md#restore-a-backup),
which keeps the newer database beside it.

A version from before this check was there cannot say so: it starts, and passes over the events it
does not know. Do not go back further than that on a data folder you want to keep.
