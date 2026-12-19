# Getting started

This tutorial starts cut0 on your Mac, opens the owner's board, ingests a folder of footage and
connects a Claude Code chat as an agent.

You need macOS 26 with Xcode or the Command Line Tools, Node.js 24 or later, and `ffmpeg` and
`ffprobe` on your `PATH`. Some features need more (face matching and visual search need Python, for
one); the first step lists what this Mac has and lacks.

## 1. Check this Mac and start the daemon

```sh
git clone https://github.com/twinkling-reality/cut0.git
cd cut0
node bin/cut0.mjs doctor
```

`doctor` lists what cut0 needs, what is there, and the exact step that fixes each thing that is
not. It changes nothing. When it says that nothing stops cut0 from starting, start it:

```sh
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

## 4. Connect an agent chat

Every agent works as a lane, and the lane comes from its token. One command mints the token and
prints the line that connects a Claude Code chat:

```sh
node bin/cut0.mjs connect --lane editor --title "The demo film" --project demo
```

It prints one line like this, with the token in place of `<token>`:

```sh
claude mcp add --transport http --scope local cut0 http://127.0.0.1:4756/mcp --header "Authorization: Bearer <token>"
```

Paste it into a terminal in the folder where you run Claude Code. It adds cut0 to Claude Code's own
settings for that folder; nothing is written into the folder. Restart the chat, or open `/mcp` in
it, to see cut0. The token is printed once, on your terminal; cut0 keeps only its hash.

The chat needs no telling: cut0 tells it to call `lane_resume` first, which names its work and
project, then `brief` for that project. Ask it to `find` something in the footage. It gets
measurements, ids and `cut0://` addresses, never your files or their paths.

## 5. Try the command line as the lane

```sh
export CUT0_LANE_TOKEN=cut0_...      # a lane token (cut0 token mint prints one)
node bin/cut0.mjs find held frame --project demo
node bin/cut0.mjs brief --project demo
node bin/cut0.mjs read cut0://project/demo
```

## Next

- [Check what this Mac needs](how-to/check-your-mac.md) says what each feature needs.
- [Start cut0 at login](how-to/start-at-login.md) keeps it running without a terminal.
- [Connect an agent](how-to/connect-an-agent.md) explains scopes, budgets and roles.
- [Enrol and manage passkeys](how-to/passkeys.md) makes every owner action need your passkey.
- [How cut0 works](explanation/architecture.md) explains the log, the records and who may write
  what.
