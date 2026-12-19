# Start cut0 at login

`scripts/dev.zsh` runs cut0 until you stop it or the Mac restarts. Installed as a service, cut0
starts when you log in and starts again if it stops. The service is a launch agent: one file in
`~/Library/LaunchAgents` that macOS's launchd reads. It runs as you, and needs no password.

## Install

1. See that nothing stops cut0 from starting: `node bin/cut0.mjs doctor`.
2. Stop a cut0 you started by hand: `zsh scripts/dev.zsh stop`.
3. Install, with the options you would give `serve`:

   ```sh
   node bin/cut0.mjs service install --data ../cut0-data
   ```

It prints the file it wrote, the command launchd will run, where the output goes, whether cut0 is
answering, and the line that undoes it. The data folder is the one `scripts/dev.zsh` uses unless
you name another, so your projects are there as before.

It installs nothing, and says why, when:

- something stops cut0 from starting, since launchd would start it again and again;
- another program, or a cut0 you started by hand, is on the port;
- there is already a `cut0.daemon.plist` that cut0 did not write;
- you give `--accept-log` or `--verify-full`, which are for one start.

Run the install again to change an option, or after you move the clone. Give every option again:
the new file replaces the old one whole, and cut0 restarts with it.

macOS may tell you that a background item was added. It is listed in System Settings > General >
Login Items & Extensions, where it can be turned off. macOS may also ask again for folders it
guards (Desktop, Documents, Downloads, other disks) or for System Audio Recording: it now asks for
`node`, where before it asked for your terminal.

## See whether it runs

```sh
node bin/cut0.mjs service status
```

It says whether the service is installed, whether launchd is running it, and whether cut0 answers
on its port. When nothing answers, read `daemon.log` in the data folder, then run `doctor`. launchd
waits about 10 seconds between starts.

While the service is installed, `zsh scripts/dev.zsh stop` does not keep cut0 stopped: launchd
starts it again. Uninstall it to stop it.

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
