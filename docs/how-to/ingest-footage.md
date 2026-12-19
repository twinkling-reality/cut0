# Ingest footage

A folder of footage is added by the owner from the board, or by the lead from the command line.
Both start the same ingest: one scan of the folder, then the same background jobs with the same
settings. No lane's token can ingest. What the owner adds is kept as added by the owner, and what
the lead adds as added by the lead.

## Add a folder from the board

In Settings, under Footage, choose "Add footage", press Return, type the full path of the folder and
press Return again. Its row then says how far it is. The film is the one that is open; a new film is
made by the same action with a project of its own, which the screen does not offer yet.

The screen sends the `ingest` action, confirmed like every owner action (with the passkey once one
is enrolled):

```json
{"op": "ingest", "project": "demo", "folder": "/path/to/footage", "title": "Demo"}
```

- `folder` is the absolute path of a folder on this Mac that cut0 can open. A whole disk, the
  home folder (or a folder that holds it) and a folder cut0 keeps its own files in are refused,
  each with what to give instead. No refusal names a path.
- `title` names the project when this folder is its first; without it the project is named by its
  id. For a project that exists it is left out; `project_title` changes a title.
- A folder the project has already is refused, and nothing is started twice. A folder whose last
  scan left something out (it failed, found nothing, or could not read a file or a folder inside) is
  looked at again when it is added again, and a clip that is in already is not read a second time.

The answer comes at once, with `ingest: {project, created, job, progress, line}`; the work goes on
in the background. The log holds the owner's own event first, with the folder and the name of the
project it makes; the project and folder events cut0 writes after it name that event
(`owner_event`), and the project and the folder are kept as made by the owner.

Folders marked as reference material, folders to skip and derived folders are options of the
command line only.

## Add a folder from the command line

The command takes the lead's token from the data folder's `lead.token` by itself, when
`CUT0_LANE_TOKEN` is not set.

```sh
node bin/cut0.mjs ingest --project demo --folder /path/to/footage --title "Demo"
```

The command looks through the folder first: one with no video, still or sound file in it, or one that
cannot be opened, is refused and nothing is made. It then waits for the scan and says how many files
the project holds. A scan that takes over a minute goes on by itself.

Each media file in the folder becomes an asset of the project. Ingest runs as background jobs:
first a proxy for every file a browser cannot play as it is, then the analysis. See
[Media analysis](../explanation/media.md) for what each job does.

- `--reference` marks the folder as reference material, not the project's own footage.
- `--skip exports,old` leaves out folders by name or by path inside the folder.
- `--derived` also ingests folders of derived files: frames, thumbnails, and editors' render and
  proxy folders. They are left out by default.

cut0 will not ingest a folder that holds its data folder or its key folder.

## Follow progress

```sh
node bin/cut0.mjs status --project demo
```

`status` reads `cut0://project/demo`: the assets, ingest progress and exports.

On the board, `/api/board/folders?project=demo` gives each added folder its own `ingest`: where
its reading-in stands (`state`), the same in a few plain words with how much of it is done
(`line`), and the counts behind them (`files`, `steps`, `unreadable`).

| `state` | What it means | `line` |
| --- | --- | --- |
| `waiting` | The scan is queued. | "Waiting to start" |
| `finding` | The scan looks at each file in the folder. | "Finding clips, 25 percent" |
| `reading` | The jobs on its clips (proxies, then the analysis) are not all finished. | "Reading in, 14 percent" |
| `done` | Every job on its clips finished. | "Read in", or "Nothing read in" |
| `failed` | The scan failed: the folder went, or cut0 may not read it. | "Could not be read" |

Two more fields say what the line leaves out:

- `waiting`: why nothing moves now, while the folder is not finished and ingest waits for the Mac:
  "This Mac is busy now. Reading in goes on by itself when it is not." The ingest line of `cut0
  status --project` names what it waits on (load or memory).
- `wrong`: what went wrong, in whole sentences: "The folder is not there any more. Put it back, then
  add it again.", "1 file could not be read. Add the folder again to try once more. 2 steps failed."

A scan that cannot read its folder fails and says why, however the folder was added; it is never
taken for an empty one. A folder that holds no media is no failure: its scan is done, and says "No
clips, stills or sound were found in the folder. Put them in it, then add it again." A file, or a
folder inside, that the scan cannot read is counted, and the rest are read in. `cut0 status
--project` gives the same sentences in `ingest.scans`, one entry for each folder that has
something to say. Failed jobs are queued again as below.

## Queue failed jobs again

```sh
node bin/cut0.mjs ingest --project demo --retry-failed        # those whose cause is handled
node bin/cut0.mjs ingest --project demo --retry-failed all    # every failed job
```

## Tune how ingest uses the Mac

These are options of `cut0 serve`:

- `--qos tier|background|utility|off` sets the QoS of ffmpeg and the extractor. With `tier`, the
  default, proxies run at utility QoS and the analysis at background QoS. One value sets one QoS
  for every job; `off` sets none. What the owner is looking at (first frames, and the previews the
  owner's board asks for) is never clamped or niced, whatever this says.
- `--load-limit <n>` is the one-minute load average above which ingest jobs and agents' preview
  renders wait: by default the number of cores, at most 20. Jobs also wait while memory pressure is
  high. What the owner is looking at never waits for the load.
- `--remux-hevc` copies HEVC video into an MP4 instead of encoding an H.264 proxy, for files that
  need no other change. It is off by default, as HEVC playback in every browser is not checked.

## Hold a file

A hold is the owner's: the `hold` action on a file or a range of it, and `release` to end it
([Owner actions](../reference/owner-actions.md)). The board has no control for either yet. A held file
is not analysed, and nothing about it reaches an agent. See [The owner, agents and privacy](../explanation/security.md#holds).
