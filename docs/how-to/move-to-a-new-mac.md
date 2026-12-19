# Move cut0 to another Mac, disk or folder

Three things make up your cut0: the clone, the data folder and the
[key folder](../reference/files.md#key-folder). Your footage is a fourth, and stays where you keep it.

## To another folder or disk on this Mac

1. Stop cut0: `zsh scripts/dev.zsh stop`, or `node bin/cut0.mjs service uninstall`.
2. Move the data folder, the clone or both. If you copied the data folder to another disk, put the old
   one away: cut0 takes two that are there for a [copy](lost-key.md#a-copy-beside-the-first-one).
3. Start cut0 with the data folder's new place. From the moved clone:

   ```sh
   node bin/cut0.mjs serve --data "/Volumes/Work/cut0-data"
   ```

cut0 finds the key folder again and reads the whole log once. `--data` can be left out when the data
folder is called `cut0-data` and is next to the clone. When only the clone was moved, cut0 says where
its data folder still is instead of starting an empty one. If it started at login, install the
service again from the new place.

## To another Mac

On the old Mac:

1. Stop cut0.
2. Run `node bin/cut0.mjs doctor --data ../cut0-data` and note the folder under "Key folder".
3. Copy these two to the new Mac, by a disk of yours or a direct connection:
   - the whole data folder, with `cut0.db` and, if they are there, `cut0.db-wal` and `cut0.db-shm`;
   - the key folder. Whoever has it can change the log unnoticed, so do not leave a copy on the way.

On the new Mac:

1. Install what [Getting started](../getting-started.md) asks for, and clone cut0.
2. Put the data folder next to the clone as `cut0-data`, or anywhere and name it with `--data`.
3. Put the key folder into `~/Library/Application Support/cut0/` (make that folder if it is not
   there). Its name does not matter.
4. Check: `node bin/cut0.mjs doctor`. Under "Key folder" it says that the key was found.
5. Start cut0. The first start reads the whole log, so a file that was damaged on the way is found.
6. Open the board with a new link: `node bin/cut0.mjs board-link`.
7. If the footage is at the same path as before, you are done. If not, ingest its folder again from
   where it is now:

   ```sh
   node bin/cut0.mjs ingest --project demo --folder "/Volumes/New disk/footage"
   ```

   cut0 knows each file by its content, so it stays the same asset with all that was decided about
   it. It is measured again, and its proxies are made again.

Agents keep their tokens: they are in the log. An agent on the new Mac needs the address and its
token in its own settings, as on the old one ([Connect an agent](connect-an-agent.md)). Passkeys
made in the browser of the old Mac follow only if your password manager carries them; if not, use a
recovery code ([Enrol and manage passkeys](passkeys.md)).

Do not go on working on the old Mac. The two logs would go different ways, and cut0 does not join
them.

## With only a backup

If the old Mac is gone and you have a backup and the key folder: put the key folder in its place as
above, then

```sh
node bin/cut0.mjs restore "/Volumes/Backups/cut0-20260102T020000Z-e1240-3f9a0c21.db" --data ../cut0-data
```

and start cut0. Proxies and posters are not in a backup. cut0 makes them again when it ingests the
footage from a folder it has not seen before; for a folder at its old path it takes them to be there.
If you still have the old data folder's `proxies`, `posters` and `store`, copy them into the new one
before you start.

With a backup and no key folder, see [When the key of the log is lost](lost-key.md).
