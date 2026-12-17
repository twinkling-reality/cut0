# The board

The board is one screen, the canvas, served by the daemon on `http://localhost:<port>`. It shows
one project's film (the first project, or the one named by `?project=` in the page's address) and
changes in place with what the owner looks at: there are no pages, tabs or sidebars. It reads the
story (`/api/board/story`, see [HTTP API](http-api.md#board-routes-get-board-origin-session)) and
the owner's live stream, and writes through the owner's begin and finish (a passkey signs when one
is enrolled).

## Levels

| Level | What it shows |
| --- | --- |
| The film | The selected scene playing with sound, as large as the window's height allows, with its film time and a ruler of the scenes inside it. Beside it: the scene's name, the agents working on it (what each is doing, each call as one plain line, and what a call read and changed), changes agents propose, and the notes. Under it, the film: section names, a tile per scene (its first frame inside a hairline edge, so a blank one stays in view, and its name; its width by its length), and one lane per thread: a line where it plays, its name over the start of each stretch. |
| A scene opened in place | Its versions on one clock (the scene as it plays, by You, beside the agents' versions until one is chosen; it is never chosen itself), in one row across the full width, as Final Cut Pro's audition window holds alternatives side by side; only the version heard has sound. Under each: who made it, its length, and Choose. A small graph shows the versions, each joined to the one it came from; a mark shows that version side by side. Past eight, the graph keeps the one playing and the newest, and Show All draws the rest. The notes and the agents working on the scene sit under the versions; a scene with one version has them beside it, or under it when that leaves its picture larger. In the film below, the opened scene takes 40% of the width and its scenes are named. |

Selecting a thread shows its purpose, what it does in each scene it spans, the agents working on it
and its notes. An agent's mark (its monogram: the first letters of its name, in a grey circle) sits
on the scene or thread it works on while one of its calls is in flight. Nothing on the board loops.

## What the owner can do

| Act | How | Owner op |
| --- | --- | --- |
| Open a scene's versions | Compare, Return, or double-click its tile | none |
| Choose a version | Choose under it, or Return on the version heard | `story_pick` |
| Split a scene | Split, or Command-B, at the playhead | `scene` with `action: "split"` |
| Merge with the scene before | Merge | `scene` with `action: "merge"` |
| Reorder | Option-Left or Option-Right, or drag the tile along its section | `scene` with `action: "order"` |
| Accept or decline a proposed change | Accept, Decline | `scene_answer` |
| Add a note to a scene or thread | Type in Add a note, then Return | `precedent` with `kind: "note"` |

Each act shows at once and is put back, with cut0's own line, if the daemon refuses it; the story is then read again, and
the line names the scenes, threads and agents it gives by id as the board names them. An act on a
scene cut0 is still saving waits; an act that cannot apply (a merge of a section's first scene, a split
off the scene) is never sent.

## Previews

A preview is made when the owner looks, never for the whole film at once: the selected scene's
(the board reads that one scene, which asks for it), and each version's shown in a scene opened in
place (`POST /api/board/preview` with the request the read gives). One being made is asked about
again every few seconds, as is one waiting while other previews are made first (a request cut0
refuses for that counts as waiting): both show the still alone, with no words. One that cannot be
shown says so, and is asked for again a little later. A preview's URL expires: a
picture keeps playing what it loaded, and a fresh URL is asked for before it expires.

## First frames

Every scene the owner can see shows its first frame at once, without a preview being made: the
scene in focus, the versions shown in a scene opened in place, and the tiles in the strip's view
once it has come to rest (`POST /api/board/stills` with the requests the read gives, the scene in
focus first, at most 24 in one call, one call at a time). The call answers within a moment; each
still not made by then is asked for again soon and shown as it comes. A tile that left the view
before the strip came to rest is never asked for. The picture shows the still until its preview
plays, and the video has it as its poster, so nothing flashes or changes size; the empty picture
shows only while a still is being made or when there is none.

## Keys

| Key | The film | A scene opened in place |
| --- | --- | --- |
| Space | Play or pause | Play or pause every version, on one clock |
| Left, Right | Previous or next scene | Hear the previous or next version |
| Home, End | First or last scene | |
| Return | Open the scene's versions | Choose the version heard |
| Escape | | Back to the film (Done) |

The ruler takes Left and Right (a tenth of a second, a second with Shift) when it has focus. Every
control is reached with Tab and shows its focus. With Reduce motion on, the levels
change at once, and nothing plays by itself.

## Typeface

The board sets its words in Inter 4.1 (`src/board/fonts/InterVariable.woff2`, one variable file with
weights 100 to 900 and the Inter Display optical sizes), from https://github.com/rsms/inter, under the
SIL Open Font License 1.1 (`src/board/fonts/OFL.txt`). The daemon serves the font with the page; the
system face stands in while it loads.
