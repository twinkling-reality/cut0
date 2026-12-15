# Getting started

This tutorial starts cut0 on your Mac, opens the owner's board, ingests a folder of footage and
connects Claude Code as an agent.

You need macOS 26 with Xcode or the Command Line Tools, Node.js 24 or later, and `ffmpeg` and
`ffprobe` on your `PATH`.

## 1. Start the daemon

```sh
git clone https://github.com/twinkling-reality/cut0.git
cd cut0
zsh scripts/dev.zsh start
```

The daemon listens on `http://localhost:4756` and keeps its data in `../cut0-data`, next to the
clone. At first start it mints the lead's token into `../cut0-data/lead.token`. `zsh
scripts/dev.zsh status` says whether it is up, and `zsh scripts/dev.zsh stop` stops it.

## 2. Open the board

```sh
node bin/cut0.mjs board-link
```

This prints a one-time link. Open it in your browser. The page trades the link's code for the
owner's session, which it keeps in memory only, and shows your film: its scenes left to right, the
threads under them and the agents working on them (see [The board](reference/board.md)). A reload
needs a fresh link: run `board-link` again.

## 3. Ingest a folder

Ingest needs the lead's token:

```sh
export CUT0_LANE_TOKEN="$(cat ../cut0-data/lead.token)"
node bin/cut0.mjs ingest --project demo --folder /path/to/footage --title "Demo"
node bin/cut0.mjs status --project demo
```

Each media file becomes an asset. Proxies come first, then the analysis. `status` shows the
project's assets, how far ingest is, its exports and open decisions. The first ingest also builds
the Swift extractor from source.

## 4. Give an agent a token

Every agent works as a lane, and the lane comes from its token:

```sh
node bin/cut0.mjs token mint --lane editor
```

The command prints the token once. cut0 keeps only its hash.

## 5. Connect Claude Code

In the folder where you run Claude Code, add cut0 to `.mcp.json`:

```json
{
  "mcpServers": {
    "cut0": {
      "type": "http",
      "url": "http://127.0.0.1:4756/mcp",
      "headers": { "Authorization": "Bearer ${CUT0_LANE_TOKEN}" }
    }
  }
}
```

Start Claude Code with the lane's token in `CUT0_LANE_TOKEN`. Ask it to call `lane_resume`, then
`brief` for the project `demo`, then to `find` something in the footage. It gets measurements,
ids and `cut0://` addresses, never your files or their paths.

## 6. Try the command line as the lane

```sh
export CUT0_LANE_TOKEN=cut0_...      # the token from step 4
node bin/cut0.mjs find held frame --project demo
node bin/cut0.mjs brief --project demo
node bin/cut0.mjs read cut0://project/demo
```

## Next

- [Connect an agent](how-to/connect-an-agent.md) explains scopes, budgets and roles.
- [Enrol and manage passkeys](how-to/passkeys.md) makes every owner action need your passkey.
- [How cut0 works](explanation/architecture.md) explains the log, the records and who may write
  what.
