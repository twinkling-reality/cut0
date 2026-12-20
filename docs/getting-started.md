# Getting started

This tutorial checks your Mac, opens an example film, and then goes from a folder of your own footage
to a film on the board.

You need macOS 26 with Xcode or the Command Line Tools, Node.js 24 or later, and `ffmpeg` and
`ffprobe` on your `PATH`. The first step says what is missing.

## 1. Check this Mac

Put cut0 in your home folder, not under `~/Movies`: cut0 only reads there, and its data stands next to the clone.

```sh
git clone https://github.com/twinkling-reality/cut0.git
cd cut0
node bin/cut0.mjs doctor
```

`doctor` lists what cut0 needs, what is there, and the exact step that fixes each thing that is
not. It changes nothing. Much of the list is for features you may never use: go on when it says that
nothing stops cut0 from starting. Every command below is run in this folder.

## 2. Look at an example film

```sh
node bin/cut0.mjs demo
```

This makes a small film out of test pictures and tones, in a folder of its own, and prints a link that
works once. Open it: the film's scenes go left to right, with the versions of each and the agents that
made them (see [The board](reference/board.md)). Ctrl-C stops it. If this is all you came for, you can
stop here.

## 3. Start your own cut0

```sh
zsh scripts/dev.zsh start
```

It prints the link that opens your board, which works once. The browser then stays signed in for as
long as you use it, up to 30 days between two visits, through restarts and updates. In another browser
open `http://localhost:4756` and press Sign in: your Mac asks whether you allow it.

cut0 runs on `http://localhost:4756` until `zsh scripts/dev.zsh stop`, and keeps its data in
`../cut0-data`, next to the clone. If something else is on that port, start it on another one, with
`CUT0_PORT=4757` before the command; the commands below find it by themselves.

The board has one empty place, "Your footage", and names the next act bottom right: `J`, "Add
footage". Until there is a film on it, the board goes on naming the next act there, and each step
below is one of them.

## The short way: let your agent do the rest

In the folder of your film, say to the agent you work with: "Use cut0 for this film, it is in" and the
folder you cloned cut0 into. It gives you a link to one page that lists what cut0 would do there: hear the
chat, show the versions it saves, read in the footage it found. Press Return, and steps 4 and 5 are done
([more](how-to/connect-an-agent.md#tell-the-agent-to-use-cut0)). Go on with step 6, or do the two by hand:

## 4. Add your footage

Press `J` and choose the folder your footage is in, in the Mac's own window. Choosing it adds it. The
first folder makes the film and gives it its name; Settings, Film, "Title" changes it. The wrong folder?
`Z` takes it out again right after, and Settings, Footage, Folders at any time.

macOS may ask once whether the program cut0 was started from (Terminal, for example) may read the place
the folder is in, such as Documents, Downloads or an external disk. Say yes, or cut0 cannot read it.

The files stay where they are. cut0 makes a copy of each clip that a browser can play, then looks at
what is seen, said and heard in it. The board says how far it is and shows the clips as they come. The
first folder takes a little longer, as cut0 builds its footage reader.

Press `L` to see the clips in the Library. To add more folders, go to Settings, Footage, Folders, "Add
footage", and choose the folder there.

From a terminal, the same is:

```sh
node bin/cut0.mjs ingest --project my-film --title "My film" --folder /path/to/footage
```

`my-film` is the film's id, which other commands ask for. `node bin/cut0.mjs status` lists the id of
each film, those made on the board too.

## 5. Connect a chat

The board now says "Connect a chat". Press `J`, which opens Settings there, and then Return. cut0 shows
one line like this, with a token in place of `<token>`:

```sh
claude mcp add --transport http --scope local cut0 http://127.0.0.1:4756/mcp --header "Authorization: Bearer <token>"
```

Press Return again to copy it, and paste it into a terminal in the folder where you run Claude Code.
It adds cut0 to Claude Code's own settings for that folder. The rest of the line then shows what
lets the chat [hear cut0 by itself](how-to/agents-hear-by-themselves.md), asks before it adds it, and with
your yes lets the chat [find cut0 again](how-to/connect-an-agent.md#a-chat-that-lost-cut0) after it was stopped.
Restart the chat, or open `/mcp` in it, to see cut0. The token is shown this once; cut0 keeps only its
hash.

From a terminal, `node bin/cut0.mjs connect --lane editor --project my-film` prints the same line.

The chat needs no telling how: cut0 tells it which film it works on and what it may do. It gets
measurements, ids and `cut0://` addresses, never your files or their paths.

The chat runs on your own Claude account, and so does anything you ask cut0 itself to do, up to 5 dollars
for one run until you set another limit ([What a run costs](how-to/runs.md#what-a-run-costs)).

## 6. Get a film

The board shows your clips until the film has a scene with a version in it. A version comes in one of
two ways.

**From the chat.** Ask it for one, for example:

> Look through my footage in cut0 and propose a first version of an opening scene, with the clips in
> order and why you chose them.

Its version appears on the open board as a scene, with no reload, and you say yes or no to it there.

You can ask on the board too: `J` there says "Say what the film is", one sentence that every chat on
the film can read, and then "Ask for a first cut". The chat finds what you asked the next time it looks
in cut0.

**From Final Cut Pro**, when the film is there already:

```sh
node bin/cut0.mjs import-fcp --project my-film --library "My Library"
```

This reads the newest automatic backup of that library, never the library itself. Reading it shows
nothing on the board yet, as cut0 does not guess which of its projects make the film. Ask the chat
you connected:

> Read the Final Cut projects of this film in cut0 and group the ones that make it into its parts, in
> order.

## 7. Get the file

A version counts once it is in the film. In the Film view go to the part with the arrow keys, press
`Down` to its versions, and `U`, "Use this version", on the one you want.

To get the whole film as a movie, go back `Up`. Among the facts at the bottom left is a row "Movie":
press "Make the movie file". cut0 makes it from your clips, with their own sound, and the row says how
far it is. When it is done the row gives the file by its name: press it to download it. If a part is not
ready, the row names it, says why, and offers what can be done. What the file holds and what it leaves
out is in [Make the film file](how-to/film-file.md).

To go on in Final Cut Pro, ask the chat:

> Export the version of the opening that is in the film for Final Cut Pro.

The file stands on that version, under "Export" among its facts. Press its name to download it, then
open it in Final Cut Pro with File, Import, XML.

## Next

- [Ingest footage](how-to/ingest-footage.md) says how to leave folders out and follow the work.
- [Connect an agent](how-to/connect-an-agent.md) explains scopes, budgets and roles.
- [Read a Final Cut library](how-to/final-cut-library.md) follows a library as you work on it.
- [Start cut0 at login](how-to/start-at-login.md) keeps it running without a terminal.
- [Check what this Mac needs](how-to/check-your-mac.md) says what each feature needs.
- [Enrol and manage passkeys](how-to/passkeys.md) makes every owner action need your passkey.
- [How cut0 works](explanation/architecture.md) explains the log, the records and who may write
  what.
