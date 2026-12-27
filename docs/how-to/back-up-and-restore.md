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
the data folder (mode 600). When the Mac was asleep or cut0 was not running at 3:00, it makes up for
that night as soon as it can. A process of its own makes the copy and reads the log in it from end to
end, so cut0 goes on answering for as long as that takes.

Then it packs the copy, to about a sixth of its size, reads it back, and keeps it only when it is the same to
the byte. A backup's name says when it was made, how many events it holds and which log it is of:
`cut0-20260102T020000Z-e1240-3f9a0c21.db.zst`. One made [by hand](#make-a-backup-now) ends in `-hand`.
After making one, cut0 checks the log in it with the key. One that fails ends in `-broken`: it cannot
be put back, and cut0 then says that the log does not hold together.

cut0 keeps the newest seven nights, and the newest one whose log holds together however old it is. One made
by hand is kept for 30 days. After each night cut0 also packs what an earlier cut0 left unpacked, and takes away
its older nights. Except for the nights before the newest seven, it deletes a backup only when a newer one that
was read from end to end holds everything in it, and never one of another log.

`restore` unpacks a backup by itself. To have the database in it as a file of its own:
`node src/packed.mjs <backup> <new file>`, or `zstd -d --long=27 <backup>`. A cut0 from before 27 December 2026
cannot read a packed one: unpack it first, then give it that file.

`node bin/cut0.mjs doctor` opens the newest one. It says when it was made, where it is, and how many
events were written since, or that it cannot be used.

## Keep them on another disk

Backups in the data folder do not survive the disk it is on. Start cut0 with a folder on another one:

```sh
node bin/cut0.mjs serve --data ../cut0-data --backups "/Volumes/Backups/cut0"
```

Give `service install` the same option if cut0 starts at login. `doctor` and `restore` remember the
folder until cut0 is started without it; after that, name it to them with the same `--backups`.

More than one data folder can use one backups folder: each keeps its own seven nights, and `restore`
lists the backups of the data folder you name before the others.

## Make a backup now

```sh
node bin/cut0.mjs backup --data ../cut0-data
```

This needs a running daemon and the lead's token, which the command reads from the data folder. cut0
keeps it for 30 days, and longer when no newer backup holds everything in it. It takes the place of no night. To
keep one for good, copy it somewhere else.

## Keep the key folder too

cut0 does not start on a log whose key is lost. A backup never holds the key, so copy the key folder
yourself, once, to somewhere other than this disk and away from the backups. `node bin/cut0.mjs
doctor` names it under "Key folder". The log key in it never changes; only a
[new chain](lost-key.md#start-a-new-chain) makes another one.

## Restore a backup

1. Stop cut0: `zsh scripts/dev.zsh stop`. One that is installed to [start at login](start-at-login.md)
   stays stopped until your next login, or until you run `node bin/cut0.mjs service install`.
2. See which backups there are:

   ```sh
   node bin/cut0.mjs restore --data ../cut0-data
   ```

3. Put one back, by its name or its path:

   ```sh
   node bin/cut0.mjs restore cut0-20260102T020000Z-e1240-3f9a0c21.db --data ../cut0-data
   ```

4. Start cut0 as usual. The first start reads the whole log.

Before it changes anything, the command copies the backup beside the database and checks that SQLite
finds it whole and that its log is as cut0 wrote it. It refuses:

- while a cut0 is using the data folder. No cut0 can start on it either until the command has ended;
- a backup that is damaged, or whose log was changed outside cut0;
- when the database that is there now holds anything the backup does not. It says how many events
  and from when;
- when the backup is of another log than the one that was in this data folder, also when the database is
  gone.

For the last two, add `--replace` if you want the backup all the same.

When you start cut0 with `--keys` or `--backups`, give `restore` the same. The commands it prints carry
them.

The database it replaces is kept beside the new one, as `cut0.db.replaced-<time>` with its two side
files, `-wal` and `-shm`. To go back to it, restore that file the same way. Delete the three when
you are sure.

What was written after the backup is not in it. That includes what opens the board and the API: tokens
and passkeys you took away since work again until you take them away again, and passkeys you added since
are gone.

What cut0 only followed comes back by itself at the next start: it reads the work folders, chats and Final
Cut backups that were on when the backup was made again, from their files on this Mac, and keeps nothing
twice. A version comes back as its file is now. What you had turned off, and typed words you dropped, stay
out of what is read again. A folder you turned on after the backup is off again: turn it on once more.

A cut0 from before this kept no list of what you had turned off or dropped. Where the data is from one,
the versions and calls come back, but typed words from that time stay out: cut0 does not guess which of
them you did not want kept. `cut0 restore` says from when to when, and cut0 says once in its log how many
it left out. They are still in the chat files on this Mac.

## Restore by hand

Use `cut0 restore` when you can: it checks the backup first. These steps do the same with no checks,
for when cut0 itself does not run.

The database is up to three files: `cut0.db`, and `cut0.db-wal` and `cut0.db-shm` beside it, which
hold the newest events until cut0 closes them in. They belong together. Move all three out of the
way and copy the backup into an empty place. Never copy a backup over `cut0.db`: SQLite would read
the old `cut0.db-wal` into it and destroy it.

The steps use the usual data folder, `../cut0-data`, and end with the old database whole beside the
new one.

1. Stop cut0, and see that it has stopped. The last line must say `down`:

   ```sh
   zsh scripts/dev.zsh stop
   zsh scripts/dev.zsh status
   ```

   When cut0 is installed to [start at login](start-at-login.md), stop it this way too. It stays
   stopped until your next login, so finish these steps before you log out. At the end, start it
   again with `node bin/cut0.mjs service install`, which keeps its options.

2. Move the old database aside. When it says that `replaced` is already there, from an earlier time,
   nothing was moved: use another name here and below.

<!-- steps: aside -->
```sh
mkdir ../cut0-data/replaced && mv ../cut0-data/cut0.db* ../cut0-data/replaced/
```

3. Unpack the backup into its place. `ls ../cut0-data/backups` lists them, the newest last. One that ends in `.db`
   is not packed: copy it there with `cp -n`.

<!-- steps: put -->
```sh
node src/packed.mjs ../cut0-data/backups/cut0-20260101T030000Z-e1200-3f9a0c21.db.zst ../cut0-data/cut0.db
chmod 600 ../cut0-data/cut0.db
```

4. Start cut0 once with `--accept-log`. The key folder remembers a newer end of the log than the
   backup has, so cut0 would not start without it:

<!-- steps: start -->
```sh
node bin/cut0.mjs serve --port 4756 --data ../cut0-data --accept-log
```

5. Look at your projects on the board. Then stop it with Ctrl-C, and start cut0 as you always do.

`--accept-log` starts cut0 even when the log does not match its chain or head, and says so in its
log. It is for this one start.

To go back to the old database, stop cut0 again, then move both back where they were:

<!-- steps: undo -->
```sh
mkdir ../cut0-data/tried && mv ../cut0-data/cut0.db* ../cut0-data/tried/ &&
  mv -n ../cut0-data/replaced/cut0.db* ../cut0-data/
```

Start once with `--accept-log` here too. Keep `replaced` until you are sure: it is the only copy of
what came after the backup.

## On another Mac

See [Move cut0 to another Mac](move-to-a-new-mac.md).
