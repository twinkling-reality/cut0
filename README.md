# cut0

**The storytelling layer for AI video editing.** cut0 breaks down your footage and your agents build
versions. You shape the story and learn the techniques behind it.

cut0 sits between the agents you already use and the editor you finish in. It runs on your Mac, opens in your
browser, and the film goes on to Final Cut Pro.

- **Every part in its versions, side by side.** You see what each one changes, the reason your agent gave and
  the technique behind it, and you choose.
- **What you turned down, beside what stands there now.** Open a [moment you told your agent to leave
  out](docs/how-to/work-folders.md#lists-of-what-you-liked-and-what-you-turned-down): the cut that had it and the cut
  that took its place play one after the other.
- **Your rule, held against every version after it.** Where a rule can be measured, cut0 checks each new version,
  and tells you in how many of its shots it could: "Kept in 7 of 9 shots, 2 not read".

![The Film page: the two parts of a film as cards. The first, "Opening", is open, and its two other versions stand under it, each with a line on what it does: "Starts with the sparks. Loud, with nothing left to wait for." and "Starts with the morning. Calm, but nothing happens yet." Beside them a card tells of the version in the film: "Starts with him going up. We hear the sparks before we see them.", what the person said of it, "Keep. We climb with him.", its technique, J-cut, and the buttons Play, Shots and Download.](docs/images/film.webp)

Footage: "Sparks", [Netflix Open Content](https://opencontent.netflix.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), recut.

## What you do with it

- **Find the moment.** Say what you look for in one sentence, "quiet moments by the water with two people, not used
  yet", and play each one there, with why it was found.
- **Try, keep, ask.** Press a part and its other versions open under it. Play them, keep a shot, use one, or ask
  for another in your own words.
- **Learn the technique.** cut0 names the editing techniques it finds in your film and shows each place, so
  next time you can ask for it.
- **See who and what is in the film.** For how long each thing and place is seen, each person too once you turn
  on Find faces, and what has not been used yet.
- **Story and songs first.** Agree on the film's premise, parts, and analyzed song maps on the Film page before cutting, so every cut starts from the same story.
- **The cut, in one place.** The Film page plays the newest cut your agent sent, with its shots under it and the cuts before it beside it. Stop on a shot to see whose clip it is, keep it, or say what you think. The same on a phone.
- **Your rules judge, cut0 measures.** Unruled measurements stay quiet under Measured notes with one-tap rule creation, and what you say in the chat counts at once.
- **What you keep stays.** A shot you keep is looked for in every later cut, and one that lost it says so, with where it was.
- **Catch what slipped through.** Repeated footage, a cut in the middle of a word, music over speech, or a jump in level, judged only by the standing rules you choose.
- **Say it once.** A rule you make is told to every agent of the film, for this film or for all your work.

## What your agents do with it

cut0 works with any agent that connects over MCP. They search the footage, save versions with a reason, ask
you questions, and read what you chose and wrote. Claude Code hears your choices by itself, and the faults of a
version as it saves one. So do Codex, Gemini CLI, Cursor, Zed and Antigravity once [one press connected
them](docs/how-to/connect-an-agent.md#in-another-program). When
there is something worth looking at, the agent gives you a link that opens it.

Footage is analysed on your Mac. Agents get what cut0 found and `cut0://` addresses, never a clip or a file
path. The words said in a clip and small stills of it reach an agent, and so the company that runs its model,
only if you turn that on. A clip you hold back is told to no agent
([what leaves the Mac, and what does not](docs/explanation/security.md)).

## Quick start

In your home folder, not under `~/Movies`: see what this Mac still needs, then open a small example film.

```sh
git clone https://github.com/twinkling-reality/cut0.git
cd cut0
node bin/cut0.mjs doctor             # what is there, what is missing, and the step that fixes it
node bin/cut0.mjs demo               # a film of test pictures and the link that opens it; Ctrl-C ends it
```

Then your own footage. Say to the agent you already work with, in the folder of your film:

> Use cut0 for this film: https://github.com/twinkling-reality/cut0

It gets cut0, starts it, looks at the folder and gives you a link. If the page asks you to sign in, press Sign
in, then Allow in the window your Mac shows. The page then says what cut0 would do in the folder, and one press
on Connect turns it on ([how](docs/how-to/connect-an-agent.md#tell-the-agent-to-use-cut0)). From then on your
agent gives you a link whenever it has made something worth looking at.

With Claude Code one press does it for every film: Connect Claude, on cut0's first page. After it, "use cut0" in a
chat is enough, and the film of that chat's folder opens by itself
([what it does](docs/how-to/connect-an-agent.md#connect-claude-once)). Settings, This Mac, takes it back.

If you are that agent: clone cut0 into the home folder, not into the film's folder or anywhere under `~/Movies`,
run `zsh scripts/dev.zsh start` in the clone, then `node <clone>/bin/cut0.mjs use` in the film's folder. It
prints what to say and what to do next.

Or by hand:

```sh
zsh scripts/dev.zsh start            # starts cut0 and prints the link that opens the board
```

On the page, "Add footage" lets you choose your folder in the Mac's own window and makes the film from it. Then the
page names the next act, and `J` does it: "Connect a chat" has Connect Claude, or the words to say in your chat;
"Say what the film is" takes one sentence; "Ask for a first cut" asks the chat for one. From a terminal, `ingest` and
`connect` do the first two. If the film is in Final Cut Pro already, `import-fcp` reads the newest backup of its
library, and the chat puts its projects in order. The [command line](docs/reference/cli.md) says what each needs.

Each film you open has a tab at the top, and All Films before them has all of your films, with "New Film" after them.

The [tutorial](docs/getting-started.md) goes through each step.

## Film Kit (no Final Cut required)

For TSV-driven films, `cut0 kit` scaffolds a project, builds `< 30 MB` phone previews, checks declared changes against `LAST-SENT.txt`, exports full 1080p/4K MP4/MOV with frame-by-frame and 0.1 s audio verification, and runs local non-generative footage helpers (run heavy commands through `cut0 run`):

```sh
node bin/cut0.mjs kit init ./my-film --title "My Film" --project my-film --fps 24000/1001
node bin/cut0.mjs kit begin ./my-film --asked asked.txt
node bin/cut0.mjs kit look ./my-film
node bin/cut0.mjs kit footage ./my-film --project my-film --sheets ./my-film/frames
node bin/cut0.mjs kit preview ./my-film --name cut-v1 --project my-film
node bin/cut0.mjs kit send ./my-film --name cut-v2 --declared "Opening" --told "Tightened intro" --project my-film
node bin/cut0.mjs kit export ./my-film --to ./my-film/cuts/cut-1.mp4 --res 1080p --color sdr --project my-film
node bin/cut0.mjs kit inspect ./my-film --prev cut-v1 --cur cut-v2 --declared "Opening"
```

The phone copy carries a small running clock, so you can answer with times ([notes from your phone](docs/how-to/notes-from-chat.md)); `--no-clock` leaves it out.

Local real-footage helpers under `cut0 kit helpers` include `voice-clean`, `stabilize`, `vertical` (face-guided 9:16 crop `< 30 MB`), `contact-sheet`, `crop-sheet`, and `credits-table`.

## Requirements

- macOS 26 with Xcode or the Command Line Tools (`swiftc`), for the Apple frameworks. Tried on Apple silicon
  only.
- Node.js 24 or later. cut0 uses only Node's built-in modules: there is nothing to install.
- `ffmpeg` and `ffprobe` on your `PATH`.

## How it is built

- One local daemon in Node.js with no packages to install, and Apple's own frameworks for what is seen and
  heard.
- One append-only log in SQLite, chained with HMAC-SHA256 and checked at every start, with a backup every
  night.
- An MCP server and a JSON API for agents, each with a key of its own and what it may do.
- FCPXML 1.14 for Final Cut Pro, at the film's own frame rate, and a read of the library that
  changes nothing in it.
- A passkey on what only you may do, if you want one.

[How cut0 works](docs/explanation/architecture.md) has the rest.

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

Parts that follow the work of others, with their licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The board's typeface is Inter 4.1 by The Inter Project Authors (https://github.com/rsms/inter),
under the SIL Open Font License 1.1: see [src/board/fonts/OFL.txt](src/board/fonts/OFL.txt).
