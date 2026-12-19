# Read a Final Cut library

The Final Cut library connector reads a copy of a library, never the library itself, and never
opens or scripts Final Cut Pro. It is the lead's: the command reads the lead's token from the
data folder.

## Read the newest backup once

```sh
node bin/cut0.mjs import-fcp --project demo --library "My Library"
```

This copies the databases of the newest finished automatic backup of that library into the data
folder, reads the copy, and writes what it found to the project. Backups are read from
`~/Movies/Final Cut Backups.localized` unless `--backups-root <dir>` names another folder.

The read alone puts no film on the board: cut0 does not guess which projects make it. Ask a connected
chat to group them into the film's parts, in order (the `film_parts` tool), or send the owner's
`film` action ([Owner actions](../reference/owner-actions.md)).

## Read a library bundle or a copy

```sh
node bin/cut0.mjs import-fcp --project demo --bundle /path/to/Library.fcpbundle
node bin/cut0.mjs import-fcp --project demo --copy /path/to/copied/library
```

A bundle is copied first, and the copy is read only if the library did not change while it was
copied; otherwise the command says to try again or read the newest backup. `--copy` names a
folder outside `~/Movies` that already holds a copied `CurrentVersion.flexolibrary`.

## Read again after each new backup

```sh
node bin/cut0.mjs import-fcp --project demo --library "My Library" --watch
node bin/cut0.mjs import-fcp --project demo --library "My Library" --watch --off
```

With `--watch`, each new finished backup is read again as a background job at background QoS, so
the changes show up as the film is worked on. `--watch` reads the automatic backups only, so it
takes `--library` and `--backups-root`, not `--bundle` or `--copy`.

A read of an unchanged library writes nothing. See [Final Cut Pro](../explanation/final-cut-pro.md)
for what a read records.

## See how to make the changes by hand

Each read after the first writes, for each project that changed, a guide with the steps to make
those changes in Final Cut Pro. The command's result counts them as `guides`, and a project with
changes whose guide cannot be made as `guides_not_made`, which the daemon log counts too; the read
is stored either way. The board reads them from `/api/board/guides?project=demo`, and agents read
them as `cut0://guide/<id>`. See [Show me how](../explanation/final-cut-pro.md#show-me-how).
