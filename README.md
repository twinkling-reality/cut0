# cut0

cut0 is a local daemon for macOS that keeps the memory of a video project: the footage as assets
with content ids, what local analysis measured in it, what agents propose, and what the owner
decided. Agents read and add to it over MCP. The owner answers on a review board. Edits leave as
FCPXML for Final Cut Pro.

Footage is analysed on the owner's Mac. Agents get what cut0 found and `cut0://` addresses, never the
footage, a frame of it or a file path. What is said in a clip goes to them, and small stills of it to
Claude, only if the owner turns that on.

## Features

- **MCP server.** Agents find, read and propose through one set of tools, over MCP or a JSON API.
- **Event log.** One append-only SQLite log, chained with HMAC-SHA256 and checked at every start.
- **Media ingest.** Proxies a browser can play, then loudness, motion, held frames, sound events,
  speech to text, Vision labels and moments, in background jobs.
- **Search.** The owner's search over moments in the footage, ranked and grouped per asset.
- **Music analysis.** A song's tempo, beats, downbeats, sections, stops, lifts and drops, measured
  on the Mac, for cuts to land on.
- **Frame lookup.** A screenshot or one frame to the clip, the source time and where the film uses
  it.
- **Previews.** Short MP4 clips of a range, a before and after, two ranges side by side, or 2 to 4
  options of the same moment played together in a grid.
- **FCPXML export.** Ranges in order as FCPXML 1.14, on each media's own frame grid.
- **Final Cut library connector.** Reads a copy of a library's newest backup and turns the changes
  between reads into observed steps.
- **Decision log and precedents.** Decisions put to the owner, and the owner's picks, noes and
  rules, each with its scope, pushed to agents when they work on that scene.
- **Checks.** Rules a detector can measure, run on every proposal of ranges and every export.
- **Levels.** Rules and precedents at the level of a person, a brand, an outlet or one work.
- **Owner passkeys.** WebAuthn signatures on owner actions, with recovery codes.
- **Activity log.** Every agent call, with what it changed, and Claude Code sessions as read-only
  lanes.
- **Ask and Agent runs.** The owner asks in plain words; the agent answers, or plans a change that
  arrives as a new FCPXML version.
- **Agent roles.** Each role an agent is given keeps a mark and a history of its work.
- **Backups.** A nightly copy of the database, the newest seven kept.

## Requirements

- macOS 26 with Xcode or the Command Line Tools (`swiftc`), for the Apple frameworks.
- Node.js 24 or later. cut0 uses only Node's built-in modules: there is nothing to install.
- `ffmpeg` and `ffprobe` on your `PATH`.

## Quick start

See what this Mac still needs, then open an example film:

```sh
git clone https://github.com/twinkling-reality/cut0.git
cd cut0
node bin/cut0.mjs doctor             # what is there, what is missing, and the step that fixes it
node bin/cut0.mjs demo               # makes an example film and prints the link that opens it
```

Then your own footage:

```sh
zsh scripts/dev.zsh start            # starts cut0 and prints the link that opens the board
node bin/cut0.mjs ingest --project my-film --title "My film" --folder /path/to/footage
node bin/cut0.mjs connect --lane editor --project my-film     # prints the line that connects a chat
```

Paste that line where you run Claude Code and ask the chat for a first version. The film screen
stays empty until there is one; press L on it to see your clips. If the film is in Final Cut Pro
already, `import-fcp` reads its library, and the chat puts its projects in order.

The [tutorial](docs/getting-started.md) goes through each step.

## Documentation

- [Getting started](docs/getting-started.md): from a clone to a film on the board.
- [How-to guides](docs/README.md#how-to-guides): connect an agent, ingest footage, enrol a
  passkey, back up and restore, read a Final Cut library, and more.
- [Reference](docs/README.md#reference): the command line, MCP tools and addresses, the HTTP
  API, the data and key folders.
- [Explanation](docs/README.md#explanation): how the log, the owner and the agents fit together,
  and why cut0 works the way it does.
- [skills/cut0/SKILL.md](skills/cut0/SKILL.md): how agents work with cut0, also served as
  `cut0://skill`.

## Tests

```sh
npm test
```

The tests make their own media with ffmpeg (test patterns and tones) and run the daemon on a free
port. See [Testing](docs/reference/testing.md) for the opt-in tests.

## License

Apache License 2.0. See [LICENSE](LICENSE).

The board's typeface is Inter 4.1 by The Inter Project Authors (https://github.com/rsms/inter),
under the SIL Open Font License 1.1: see [src/board/fonts/OFL.txt](src/board/fonts/OFL.txt).
