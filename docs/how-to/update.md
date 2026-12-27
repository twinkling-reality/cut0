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
again when the new version needs them to be, so the first start can take longer than usual: 10 to 40
seconds for a log of a million events, and more on a busy Mac or a slow disk. The board opens when it
is through. Until then cut0 says what it is doing and how far it is, in `daemon.log` and wherever you
wait for it:

```text
cut0 reads its log before it opens the board. This waits for it.
  It checks that its log is whole: 638,976 of 1,000,053 events.
```

`zsh scripts/dev.zsh start` and `node bin/cut0.mjs service install` wait for as long as it goes on, and
`zsh scripts/dev.zsh status` and `node bin/cut0.mjs service status` say how far it is. There is nothing
to stop or start meanwhile. Proxies and posters stay. Tokens, the board's
passkeys and the key folder stay. The board link is a new one, as after every start.

## Go back to the earlier version

As long as the newer version has written nothing that the earlier one would misread, you can go back by
starting the earlier one. From the first such event on, the earlier one does not start on that log, and
says so:

```text
cut0 will not start: the log was written by a newer cut0, version 0.2.0, and this one is version 0.1.0. ...
```

It changes nothing. `--accept-log` does not get past it, since the earlier version would leave those
events out of everything it shows. Either update the clone again, or go back with the data too: put
back the backup from before the update with [`cut0 restore`](back-up-and-restore.md#restore-a-backup),
which keeps the newer database beside it.

A version from before this check was there stops too once an ask or a rule was taken back, a kept shot
was asked back, or a new chain was begun. It says so in other words, behind an error of its database:

```text
no such column: cut0 will not start. A newer cut0 wrote this log, and this older one cannot read all of it. ...
```

The way back is the same: `cut0 restore` with the newer version first, then start the earlier one. It
reads the version files saved since the backup again by itself, but not what your followed chats held
since then.

Run one version at a time on a data folder. An earlier one from before this check that is started while
the newer one runs changes the tables before it finds the port taken. The newer one notices, builds them
from the log again, and says so in its log file. Nothing is lost.
