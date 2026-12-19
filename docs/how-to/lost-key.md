# When the key of the log is lost

cut0 chains every event of its log under a key, and keeps that key in the
[key folder](../reference/files.md#key-folder), away from the log. Without the key it cannot check
the log, so it does not start:

```
cut0 will not start: the event log in <data folder> was chained with a key that is not in <key folder> ...
```

## First, look for the key folder

Moving the data folder or the clone does not lose it: cut0 finds it again by itself. It is gone only
when `~/Library/Application Support/cut0/` was deleted, or when the data folder came from another
Mac without it. Look on the old Mac and in a backup of your home folder. Copy what you find into
`~/Library/Application Support/cut0/` under any name and start cut0 as usual. Nothing is lost then.

## See what the log can still prove

```sh
node bin/cut0.mjs lost-key --data ../cut0-data
```

This reads the whole log with every key it can find and changes nothing. It says which events are
proven and by which key, and what can be done. When the log was changed rather than its key lost, it
says that, names the first event that shows it, and points to
[a backup](back-up-and-restore.md#restore-a-backup) instead.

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

cut0 never does this by itself, and `--accept-log` does not help with a lost key.
