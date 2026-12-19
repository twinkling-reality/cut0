# Start cut0 at login

`scripts/dev.zsh` runs cut0 until you stop it or the Mac restarts. Installed as a service, cut0
starts when you log in and starts again if it crashes. The service is a launch agent: one file in
`~/Library/LaunchAgents` that macOS's launchd reads. It runs as you, and needs no password.

## Install

1. See that nothing stops cut0 from starting: `node bin/cut0.mjs doctor`.
2. Stop a cut0 you started by hand: `zsh scripts/dev.zsh stop`.
3. Install, with the options you would give `serve`:

   ```sh
   node bin/cut0.mjs service install --data ../cut0-data
   ```

It is done when the cut0 that launchd started has your data folder and answers on its port. With a
long log that can take a while, and it says so. Then it prints the file it wrote, the command
launchd runs, where the output goes, and the line that undoes it. The data folder is the one
`scripts/dev.zsh` uses unless you name another, so your projects are there as before.

It changes nothing, and says why, when:

- something stops cut0 from starting, or an option is one it could not start with;
- a cut0 you started by hand has the data folder: only one can at a time;
- another program, or a cut0 with another data folder, is on the port;
- there is already a `cut0.daemon.plist` that cut0 did not write;
- an option is mistyped, or is `--accept-log` or `--verify-full`, which are for one start.

When everything looked right and the new cut0 still does not come up, the install fails and says
why. The service you had is put back and started again; with none before, nothing stays installed.
Ctrl-C while it waits does the same.

## Change an option, or move the clone

Run the install again and name only what changes. The rest stays as it is installed: the data
folder, the port and every other option.

```sh
node bin/cut0.mjs service install --max-runs 2
```

A list such as `--footage` is replaced whole, so name every folder of it. The data folder changes
only when you name another with `--data`, and then the install says the old one and the new one. To
drop an option, uninstall and install without it. After you move the clone, run the install again
from where it is now.

macOS may tell you that a background item was added. It is listed in System Settings > General >
Login Items & Extensions, where it can be turned off. macOS may also ask again for folders it
guards (Desktop, Documents, Downloads, other disks) or for System Audio Recording: it now asks for
`node`, where before it asked for your terminal.

## See whether it runs

```sh
node bin/cut0.mjs service status
```

It says whether the service is installed, whether launchd is running it, and whether its cut0
answers. When it does not run, it says why, and prints the whole command that installs it as it is
now.

## When it is started again

| What happened | What launchd does |
| --- | --- |
| cut0 crashed, or was killed | Starts it again, at most once in 30 seconds. After five crashes in a row right after a start, cut0 says so in its log and stays stopped. |
| You stopped it, with `zsh scripts/dev.zsh stop` for example | Nothing until your next login. |
| It cannot start, and waiting would not help: a folder that is gone, a log that does not match | Nothing until your next login. `service status` and `daemon.log` say why. |
| The port is taken or the data folder's disk is not connected | Nothing. cut0 itself waits and tries again for ten minutes, then stops and says why. |
| The disk with the data folder is full | Nothing. cut0 itself waits, says so once in its log, and starts when there is room. |
| `node` or the clone is no longer there | Tries again every 30 seconds, for as long as it is installed. `service status` says what is gone. |

To start it at once, run the install again. To stop it for good, uninstall it.

## Undo it

```sh
node bin/cut0.mjs service uninstall
```

cut0 stops and no longer starts at login. Only the agent's own file is removed: the data folder,
the key folder and the log stay. An agent file that cut0 did not write is left alone.

## Keys

The agent file holds paths and options only. A key in your shell's environment is not copied into
it, and `install` names the ones it left out:

- The Fireworks key goes in `fireworks.key` in the key folder ([Runs](../reference/runs.md#route)).
- Runs on Anthropic use Claude Code's own sign-in, not an `ANTHROPIC_API_KEY` from your shell.
