# Ingest footage

Ingest is the lead's: it needs the lead's token, from the data folder's `lead.token`.

```sh
export CUT0_LANE_TOKEN="$(cat ../cut0-data/lead.token)"
```

## Add a folder

```sh
node bin/cut0.mjs ingest --project demo --folder /path/to/footage --title "Demo"
```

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

The owner holds a file, or a range of it, from the board. A held file is not analysed, and
nothing about it reaches an agent. See [The owner, agents and privacy](../explanation/security.md#holds).
