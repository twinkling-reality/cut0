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

## When cut0 is not there

What is wrong with cut0 itself stands in the top line, beside the film's name in place of the count,
with what to do, on every view, for as long as it is so:

| It says | When |
| --- | --- |
| cut0 cannot save. Stop it, then in Terminal: cut0 doctor | Its event log does not hold together, so nothing sent is kept. It stands before all the others. |
| cut0 is not running. In Terminal: zsh scripts/dev.zsh start | Nothing answers. |
| cut0 is not answering. Trying again. | cut0 takes the call and gives no answer in 10 seconds. |
| This page needs a new link. In Terminal: cut0 board-link | cut0 answers and does not know the owner any more. With a passkey enrolled: This page needs opening again. Reload it. Signed in from another tab, the page goes on by itself. |
| cut0 was updated. Reload this page. | It was started with other page files than the ones open here. |
| This Mac was asleep. Catching up. | Until the page is read again. |

Meanwhile the page stays as it is. What it was about to read waits and is asked again every two
seconds; once cut0 answers the line goes and the page is brought up to date. What the owner sends
is refused where it was typed, and the words stay in the field; those typed in the ask come back when
the page is reloaded for one of these.

## What waits for the owner

While something waits for the owner, the last place of the command row names the next one: `J`, the
act and the part's name, for example "Answer Harbour". It never shows a number and nothing opens by
itself. `J`, or a press on it, goes there from any view. The question stands under the picture of the
version it is about, else of the version the part plays: its left edge on the picture's, or as near as
the right margin lets it. Who asks and when stand over it, the answers under it on 1, 2, 3. After an
answer nothing moves: the answer stands where the question was, and the corner names the next thing.
Under an answer to a question an agent posted stands `C`, "Change your answer": the question comes back
with the answer given marked, and another one counts from then on. The same key stands where the post is
read at its part ("Posted"). A decision in the story has no such key: it is reversed first.

A question about a song or a shot is heard and seen there. The shot it is about and each answer with
something to play stand as pictures in the row under the part, with the line under each saying where
its song starts or how long it plays. `J` opens the question on the first of them; Left and Right move
between them and Space plays the one in hand: the same pictures with each song. The question stays beside what
plays, with the answer that plays in bold; Left and Right then go on with the other one, and a number
answers. A clip not made yet is
made then, and the line says "Plays once it is made" until it plays. Up goes back to the part, or to the held
version among the others, and Down to the answers again. An answer with nothing to play stands only
under the question, and a question with none of these reads as before (see [What a question
plays](story.md#what-a-question-plays)).

The line under a part's name says what waits there ("question waiting") only for the part the owner is
on and the one the corner names. The rest stand in the Agents view, under "Waiting for you". The same
line says "Not in the film" of a part that plays nothing, while other parts are in the film.

| What waits | The read that gives it | What an answer sends |
| --- | --- | --- |
| A version held on a question | the story, `held` | `hold_answer`, or in words with `/`; `hold_lift` (G, go ahead without an answer); `hold_decline` (X, drop the version) |
| A run at its plan | `/api/board/runs`, `needs: "plan"` | `run_go`, `run_decline` |
| A run whose versions wait for a pick | the story, a choice of kind `run` | `run_pick` |
| A question about a part | the story, a choice of kind `decision` | `story_pick` |
| A ruling an agent passed on from the owner's chat | the same, `status: "relayed"` with `relayed` | `story_pick` |
| A change to the film's parts | the story, `proposals` | `scene_answer` |
| A decision an agent posted | `/api/board/state`, `posts` | `answer`, in words with `/` |
| An answer to a post an agent passed on | the same, `status: "relayed"` | `confirm` |
| A page cut0 may listen to | the stream's `waiting`, `listens` | `listen_go`, or `POST /api/owner/listen/stop` |
| The newest version of a part lost a shot the owner keeps, or cut it short | `/api/board/keeps`, `broken_in`; how, from the version's `keeps` | `ask_agent` with `shot_back` for each, or `keep` with `let_go` |
| The newest version of a part changes one he locked | the same, `changed_in` | `lock` on that version, `lock` with `unlock`, or a `cut` verdict on it |
| A rule an agent suggests | `/api/board/rules/waiting` | Read and answered in Techniques, which opens at it |

What an agent has stopped for (a held version, a run at its plan or its pick) comes first, then the
oldest, then what a new version broke, then a suggested rule, since nothing waits on one. A version is
offered once: its kept shots first, its lock when they are settled. It is not offered while a shot it
lost is asked back, nor after the owner gave it a verdict or chose it. A version he chose plays
as he chose it when its file is saved again, so its own line says "A kept shot is gone" only when the
film lost the shot (`in_film` in `/api/board/keeps`), and nothing when cut0 cannot tell. A question asked before the version now
in the film, or about a version since replaced, is read at its part and not offered. A question with
no asker or no time on record is not shown. Other posts are read at their part (`P`) and take a
`comment`. The Agents view
lists what waits as the first section of its list; Return there goes to it.

## The address a chat gives

A chat that has made something to look at gives one address for all of it, `/#/see/<ids>`, the ids
joined by a dash: versions (`b3-b4-b5`), a question (`d7`, `p9`), or both. It holds ids alone, no path,
no name and no key, and it signs nobody in. `/#/p/<id>` still opens a post.

| What it names | What opens |
| --- | --- |
| One version | Its part, that version in hand with what it does and why, among the others |
| Several versions of a part | The same, with only those beside the one in the film; Up, then Down, shows all |
| A question | The question with its answers; one that was answered, the answer |
| Things of several parts | The first; `J` goes on to the next, before anything else that waits |
| Something that has a newer one | What it names, the line "A newer version has come since", and `J` goes to it |
| Something cut0 does not hold any more | The film, and one line that says so |
| A version of no part on the line | Its shots |

`GET /api/board/link?to=b3-b4` (the owner's session) reads the same: `project`, `things`, `gone`,
`newer` and `line`.

Opened in a browser that is not signed in, the page says how to sign in, and goes on to the address by
itself once that is done, in this tab or another.

## A film with nothing in it

With no film, or one with no versions, the film has one place, "Your footage", and the corner names
the one act that comes next:

| What the reads say | What stands there | The act |
| --- | --- | --- |
| No film, or a film with no footage | One empty place | Add footage: the folder's full path, sent as `ingest`. The first folder makes the film, named after the folder |
| A folder being looked through | How far it is | None |
| A folder that gave nothing | What went wrong, in cut0's words | Add footage, with the same path to add again |
| A folder not read because ffmpeg or ffprobe is missing, or where what failed can work now | What is wrong and what fixes it | Try again: `POST /api/owner/try-again` for that folder. While nothing has changed it says "Not tried." |
| Clips, and no chat connected | The clips' pictures, how far the rest is | Connect a chat, in Settings |
| A chat connected, no premise | The chat, and when it was last heard from | Say what the film is: `project_premise` |
| A premise, nothing asked | The premise | Ask for a first cut: `ask_agent` about the whole film |

The screen goes on from one to the next by itself. A question an agent asks before anything is cut
comes before these.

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
