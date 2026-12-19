# When the key of the log is lost

cut0 chains every event of its log under a key, and keeps that key in the
[key folder](../reference/files.md#key-folder), away from the log. Without the key it cannot check
the log, so it does not start:

```
cut0 will not start: the event log in <data folder> was chained with a key that is not in <key folder> ...
```

## First, look for the key folder

Moving the data folder or the clone does not lose it: cut0 finds it again by itself. Four things can
look like a lost key:

- You start cut0 with `--keys <folder>`, and it was left out or mistyped. cut0 looks for other key
  folders in `~/Library/Application Support/cut0/` only, so name yours again. The message says which
  key folder this data folder was last used with.
- The data folder is a copy, and the one it was copied from is still there with its key folder. See
  [A copy beside the first one](#a-copy-beside-the-first-one).
- The key is there and cannot be read. The message then names the file and the command that opens it,
  such as `chmod 600 <key folder>/log.key`. That key is not lost.
- The data folder came from another Mac without its key folder, or the key folder was deleted. Look on
  the old Mac and in a backup of your home folder. Copy what you find into
  `~/Library/Application Support/cut0/` under any name and start cut0 as usual, or name it with
  `--keys <folder>`.

Nothing is lost in any of these.

### A copy beside the first one

A key folder keeps where its log ends, so it is for one data folder. cut0 never starts a copy with the
key folder of the data folder it was copied from while that one is still there: each would write over
where the log of the other ends.

- When that key folder is in `~/Library/Application Support/cut0/`, start the copy without `--keys`. It
  gets a key folder of its own, and from there on each goes its own way.
- When it is anywhere else, give the copy a key of its own:
  `node bin/cut0.mjs lost-key --data <copy> --start-new-chain`. In the copy, the events from before
  that can no longer be proven; the first one stays as it is.
- When you moved the data folder by copying it, put the old one away first, then start.

## See what the log can still prove

```sh
node bin/cut0.mjs lost-key --data ../cut0-data
```

This reads the whole log with every key it can find and changes nothing. It says which events are
proven and by which key, and what can be done. When the log was changed rather than its key lost, it
says that, names the first event that shows it, and points to
[a backup](back-up-and-restore.md#restore-a-backup) instead. Add `--keys <folder>` here and below when
you start cut0 with it.

## Start a new chain

When the key is gone for good, stop cut0 and run:

```sh
node bin/cut0.mjs lost-key --data ../cut0-data --start-new-chain
```

Nothing is taken out of the log and nothing in it is rewritten: every project, decision and
measurement stays and is used as before. cut0 makes a new key and writes one more event, which holds
a digest of all the events before it. That event is there for good. It means:

| | Events before the new chain | Events after it |
| --- | --- | --- |
| Changed before that day | Cannot be known, then or later. | |
| Changed after that day | Noticed at the next start: one of them was changed, not which one. | Noticed, with the number of the event. |
| Cut off the end | | Noticed. |

After it cut0 starts as it did before the key was lost. Two things to do then:

1. Open the board with a new link: `node bin/cut0.mjs board-link --data ../cut0-data`.
2. Keep a copy of the key folder somewhere other than this disk. `cut0 lost-key` names the folder.

cut0 never writes over a `log.key` that is there. If you find the old key folder after a new chain was
begun, keep it: the log needs the new one now, and backups from before that day need the old one.

cut0 never does this by itself, and `--accept-log` does not help with a lost key.
