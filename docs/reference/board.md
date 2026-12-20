# The board

The board is the owner's screen, served by the daemon on `http://localhost:<port>`. It shows one film
in six views and changes by itself as agents work. It reads the story (`/api/board/story`, see
[HTTP API](http-api.md#board-routes-get-board-origin-session)) and the owner's live stream, and writes
through the owner's begin and finish (a passkey signs when one is enrolled).

The film's name stands top left, the names of the views beside it, with the one in front on a filled
bar, and at the far right one button: [what your chats need and do](#the-button-at-the-top-right). `Q` and `E` step to the view before and after it, and a press on a name opens it. The keys that
apply now stand bottom right, each with what it does, and each can be pressed there too.

On every page a press on the film's name shows what is known of the whole film, and under that all
films as cards, the one worked on last first: what its newest version looks like, its length or how
many chats work on it now, and a blue dot where something waits for the owner. The arrows go from card
to card, and `Return` or a press opens that film in place of this one. "New film" after them begins one:
nothing is made until footage is added, and `Esc` goes back. From the films `Esc` goes back to the page
they were opened on, and a film chosen there opens on Film. A film with no footage and no version has
no card.

## The six views

| View | What it shows |
| --- | --- |
| Film | The film, in order: each part a card with its name and how long it plays, or what waits there. Press a part and its other versions open under it, with one card that says what is known of the version in hand. |
| Library | Every clip, in groups: what is seen, who is in it, what is said, when and where it was taken, and what the film uses. A field searches what is seen or said. The chosen clip stands large, with its moments and facts. |
| Breakdown | Who and what is in the film, and for how long: people, things and places, first those in the film, then those only in the footage. |
| Review | What agents noted on the film, what the checks found, and how the film stands in Final Cut Pro. |
| Techniques | First Learned, where there is something: the moments the owner liked and turned down, each beside [what stands there now](../how-to/work-folders.md#lists-of-what-you-liked-and-what-you-turned-down), and what came out of his notes. Then where each editing technique stands in the film, as the picture of the shot it stands on, with the number of places. Then those that only other versions have. The chosen one says what cut0 measured there and what it does to the viewer. And the film's own rules, with those agents suggest. |
| Settings | The film's title and premise, what agents may do, what runs may cost, the footage, and what is set once for each chat. |

## Parts, versions and shots

A part is a stretch of the film, and its versions are the ways agents have cut it. The card of a part shows
what it plays now. A press on it, `Return` or `Down` opens it; a press beside the cards or `Esc` closes it.
The other rows of the film then fold to a small picture and the name, so the whole film stays in view.

With a part open, `Return` or "Shots" opens the shots of the version in hand, or of the one in the film. This is a place inside Film:
every shot as a picture, the film's parts with their versions at the left, and the shots a version lost
beside those it has. `Esc` goes back to the film.

## Techniques in the film

`Space` plays the shot a technique stands on, in its version and with its sound; a J-cut starts where the
sound of it comes in. `Return` goes through its places, the film's first. With nothing cut yet, the view
shows the techniques found in the footage.

A technique that stands nowhere in the film is not listed. `S` opens the search, which finds it by its
name, by another name it has, or by what it is.

## The film as a file

| File | Where it stands |
| --- | --- |
| The whole film as one movie | Behind the film's name at the top left, "Movie file". "Make the movie file" makes it. While it is being made the line says how far it is and what it is making, with "Stop". If a part is not ready, the line names the part, the reason and what can be done. The finished file stands there by its name, and a press on the name downloads it. See [Make the film file](../how-to/film-file.md). |
| A version for Final Cut Pro | On the version, "Download": the file a chat wrote for it. |

## Addresses

| Address | What it opens |
| --- | --- |
| `/` | The film last looked at in this browser, else the one last worked on that has footage in it |
| `/?project=<id>` | That film |
| `/?new=1` | The screen that asks for the footage of a new film |
| `/#/p/<id>` | What an agent posted, at the part it is about |
| `/#/x/<id>` | The version an exported file is of, with its Download |
| `/#/part/<id>` | That part, open. The page keeps it in the address while a part is open |

## What the owner can do

| Act | How | Owner op |
| --- | --- | --- |
| Put a version in the film | `U` on the version | `story_pick`, or `run_pick` for a version a run made |
| Say what a version is worth | `V` on the version, then `1` to `4`, and a reason if wanted | `verdict` |
| Ask for a new version | `N` on the part or the version, then what it should do differently | `version` |
| Ask about what is in hand | `/`, then `Tab` chooses who is asked | `ask_agent`, or a run of cut0's own agent |
| Keep a shot, or let it go | `K` on the shot | `keep` |
| Lock a version, or unlock it | `K` in the shots with no shot chosen | `lock` |
| Ask for a lost shot back | `B` on the lost shot | `ask_agent` with `shot_back` |
| Make the film's movie file | "Make the movie file" on the film | `POST /api/owner/deliver/make` |
| Name a person or a clip | `R` in Library or Breakdown | `name_person`, `asset_label` |
| Hold a clip back from every agent, or let it go | `H` in Library | `hold`, `release` |
| Look at a held clip, whose pictures cut0 does not show | `O` in Library | `POST /api/owner/show-in-finder` |
| Close, verify or reopen a note | `A`, `V` or `O` in Review | `note_status`, `note_verify`, `note_reopen` |
| Say a finding is fine as it is, or bring it back | `F` in Review | `finding_fine` |
| Ask for a technique in another place | `/` in Techniques | `ask_agent` |
| Make, change or drop a rule | `N` in Techniques, or `Return` on the rule | `rule` |
| Change a setting | `Return` on it in Settings | `setting` and the settings' own ops |

Parts are split, merged and put in another order by agents, as changes they propose; the owner accepts
or declines each on the film. The owner's own ops for it are in [Owner actions](owner-actions.md).

An act shows at once. If the daemon refuses it, the screen is put back, says why in cut0's own line and
reads the story again.

## When cut0 is not there

What is wrong with cut0 itself stands in the top line, beside the film's name in place of the count,
with what to do, on every view, for as long as it is so:

| It says | When |
| --- | --- |
| cut0 cannot save. Why | Its event log does not hold together, so nothing sent is kept. It stands before all the others. Why opens Settings, This Mac, where "Saving" says what puts it right. |
| cut0 cannot save. The disk is full. | A write failed because the disk is full, and there is still no room on it. |
| cut0 stopped. This page goes on when it runs again. | Nothing answers. |
| cut0 is not answering. Trying again. | cut0 takes the call and gives no answer in 10 seconds. |
| You are signed out. Sign in | cut0 answers and does not know the owner any more. Sign in asks on this Mac, or for the passkey, as the page below does. Signed in from another tab, the page goes on by itself. |
| cut0 was updated. Reload this page. | It was started with other page files than the ones open here. |
| This Mac was asleep. Catching up. | Until the page is read again. |

Meanwhile the page stays as it is. What it was about to read waits and is asked again every two
seconds; once cut0 answers the line goes and the page is brought up to date. What the owner sends
is refused where it was typed, and the words stay in the field; those typed in the ask come back when
the page is reloaded for one of these.

## A page that only holds a message

Where there is no film to show, the page has cut0's name, one large line, at most one quiet line and at most one
button. It goes on by itself to the address it was opened with.

| It says | When |
| --- | --- |
| Sign in to cut0 | Nobody is signed in in this browser. Sign in opens a window on this Mac with a number, and the page shows the same one: Allow there signs this browser in ([how that is kept safe](../explanation/security.md#signing-in-on-this-mac)). With a passkey enrolled, that comes first. Another way goes on to the next. |
| Sign in with a link | The last way, and the only one where cut0 may open no window: the whole line for Terminal that prints a [one-time link](cli.md#board-link). |
| cut0 is not running, cut0 is busy, cut0 is starting | Nothing answers, with how this cut0 is started again: by itself where it is the Mac's service, else the whole line for Terminal, as it was when this browser was last signed in; it takes the call and says nothing; it still reads its log, with how many of its records it has read. |
| The page could not open, The film could not open | cut0 answered with a refusal, and its reason where it gave one. |
| There is no page here | The address names no page of cut0's. |
| This question is gone, This is no longer here | What a link of an agent's named is not in cut0 any more. |

A browser stays signed in for 30 days from the last time it opened cut0, through restarts and updates. Settings,
This Mac, This browser: Sign out.

## The versions of a part

The versions of the open part hang under it on lines. The newest four stand first, then one card with how many
older ones there are; a press on it opens them all in the same place. Only the others stand there: the part's own
card is the version in the film, and says so at its end ("In the film now, v3").

- **Its name** is what it does: the `line` of its file, else its `direction`, else the words of its own name
  without the part's ("Harbour v2 slower" is "Slower"), else what cut0 measures against
  the version in the film, such as "4 shots fewer, 12 s shorter, music from the start"
  (`/api/board/shots/against` in the [HTTP API](http-api.md)). Its number stands small at the end. Of two in a
  row with the same words the later one says under them what changed since the one before.
- **At its end** stands what is news about it, and only then: what waits there, what it lost of what the owner
  keeps, "Working now", or "New" since the owner last looked.
- **Their order and day** go by when each was made. One read from a work folder is of the time its file was saved, as
  the clock of the Mac in front of the owner has it, not of the day cut0 read it.
- **Under it** go a version's name in words ("Boats first" where others are "v3"), and what is news about it, where
  beside what it does they would take more than half the line.
- **Picture.** The first shot where it differs from the version in the film. One that differs only in its sound
  keeps its first shot. A version with a finished movie beside its file has the first picture of that movie.

Which version is in the film is the story's `in_film` ([The story](story.md)): the one the owner picked, else the
one in the newest whole film, else the newest, and then the page says "Newest" and draws no blue line. That version
is what the part shows, plays, opens under Shots and is as long as, also where Final Cut still plays an older cut
there; under Shots that cut stands last, "In Final Cut Pro", where it is no version of its own.

The card beside them is about the version in hand, the one in the film until another is pressed: what it does,
whether it is in the film, its number, day and shots, then why it was made, what the owner said of it, what it
changes (of the one in the film, "Kept shot gone" where it lost one the owner keeps) and its techniques. Under that
is what can be done: "Use this version", "Play", "Shots", "Download". The blue line goes to the version in the film
and moves with "Use this version".

"Play" or `Space` plays the version large; the name, the place and the length stand over it. While it plays, the
question that is open on it stays beside it. Left and Right play the version beside it. A version with no movie yet is
made first, and the button says "Plays once it is made" until it plays.

## What the owner said

What the owner said in words stands where it belongs, newest first, the words alone (`/api/board/said` in the
[HTTP API](http-api.md)): what was asked of the agents, notes, answers, comments, and words kept as words.

- **A part.** "You said" on the version in the film: the newest, then "and 4 more", which opens all of them
  in the same card, each with its day. `Esc` closes them.
- **A version.** What was said of that version, and the verdict on it with its words ("Drop. Too long."). Where it
  became something learned, a press opens that in Techniques.
- **A shot.** "You said" at that shot in Shots, in every version that plays it.
- **The film.** Behind the film's name at the top left, with what the film is about.

An answer stands under the question it answers. The last thing asked of a part and its answer stand in the
small panel `/` opens.

## What waits for the owner

While something waits for the owner, the command row names the next one first: `J`, the
act and the part's name, for example "Answer Harbour". It never shows a number and nothing opens by
itself. `J`, or a press on it, goes there from any view: the part opens, and the question stands in the card of
the version it is about. Who asks and when stand over it, the answers under it on 1, 2, 3, the last "In your own
words". After an
answer nothing moves: the answer stands where the question was, and the corner names the next thing.
Under an answer to a question an agent posted stands `C`, "Change your answer": the question comes back
with the answer given marked, and another one counts from then on. A decision in the story has no such key: it is reversed first.

A question about a song or a shot is heard and seen there. The shot it is about and each answer with
something to play stand as cards under the part, with the line under each saying where
its song starts or how long it plays. `J` opens the question on the first of them; Left and Right move
between them and Space plays the one in hand: the same pictures with each song. The question stays beside what
plays, with the answer that plays in bold; Left and Right then go on with the other one, and a number
answers. A clip not made yet is
made then, and the line says "Plays once it is made" until it plays. Up goes back to the part, or to the held
version among the others, and Down to the answers again. An answer with nothing to play stands only
under the question, and a question with none of these reads as before (see [What a question
plays](story.md#what-a-question-plays)).

Whatever waits reads the same in every view that shows it: who asks and when, the pictures of the shots it is
about, the question, the owner's own words where it rests on them, the answers on their numbers, then the
reason, two lines of it until `W` opens the rest. A kept shot that is gone is shown over its question. A
suggested rule is the rule, then the words it rests on. Wherever `Space` plays, the command row offers it.

A part's card says at its end what waits there ("Question"). All of it stands behind
[the button at the top right](#the-button-at-the-top-right), under "Needs you". The same place says "Not in the film" of a part that plays nothing, while other parts are in the film.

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
| A rule an agent suggests | `/api/board/rules/waiting` | `rule`; read in Techniques, which opens at it, or behind the button at the top right |

What an agent has stopped for (a held version, a run at its plan or its pick) comes first, then the
oldest, then what a new version broke, then a suggested rule, since nothing waits on one. A version is
offered once: its kept shots first, its lock when they are settled. It is not offered while a shot it
lost is asked back, nor after the owner gave it a verdict or chose it. A version he chose plays
as he chose it when its file is saved again, so it says "Kept shot gone" only when the
film lost the shot (`in_film` in `/api/board/keeps`), and nothing when cut0 cannot tell. A question asked before the version now
in the film, or about a version since replaced, is read at its part and not offered. A question with
no asker or no time on record is not shown. Other posts open by their address (`/#/p/<id>`) and take a
`comment`.

## The button at the top right

Every page has it in the same place, and `A` presses it. It says the most important thing that is true:

| It says | When |
| --- | --- |
| Connect your chat | A chat waits to be connected |
| Reconnect your chat | One that was connected to this film does not hear you any more |
| 2 need you | Questions, versions, plans and rules wait for an answer |
| 3 working | Chats are at work |
| Ask | None of these |

It opens one panel over the page, and what is behind steps back. `Esc`, `A` or a press outside closes it, and
the page is as it was.

- **Needs you.** The first thing that waits stands in full: who asks and when, the picture it is about, the
  question, and its answers as buttons that say what they mean. The others are one line each; a press opens one
  and folds the last. A connection that waits stands first, and is answered here too.
- **Your chats.** One row each, those at work first: the part it works on as a picture, its name, what it does in
  its own words, and since when. A press opens the row: its last steps, then Show it in the film and Ask it, with Stop for
  what cut0 started itself, and Settings for this chat, where its switches and Disconnect are. Two chats that ask
  the same stand in one row, and the answer goes to both. One that does not hear you says Not connected and carries
  Reconnect, or Connect when it never was.
- **Done today.** One line of counts; a press opens what was made, newest first.
- **The field** stays at the foot. `/` goes to it. It asks or says what to change, about the part that is open on
  the film, and says at its right who gets it; a press there chooses another chat. What came back stands over it.

With cut0 not answering, what stood there last stays, with the time it is from, and nothing can be pressed.

`GET /api/board/agent-work` (see [HTTP API](http-api.md)) gives the chats, and whose question each thing
that waits is. A chat's sentence is the step it marked in its own list or wrote down with
`lane_checkpoint`; without one, the title of the newest agent it started. No line of the log stands for it.
While cut0 itself looks at the pictures of new clips it stands among those who work, as `cut0`, with how many
are left; when it waits it says why: this Mac is short of memory, or other programs use nearly all of it.

## Who answers an ask

`/` opens the field on what is in hand, and the field says who gets the words: the chat connected to this film
by its name, with the model it said it runs, or the agent at work on that part. Where several agents could take
it, the words wait for the next one that asks cut0, and the field says so. `Tab` gives them to cut0's own agent
instead, where cut0 can start one: the field then names the model of its last run, and over it stands on whose
account it runs and what it may cost at most. With no chat connected cut0's own agent is the only one named.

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

## Turning cut0 on for a folder

`/#/see/s4` opens what an agent asked for with [`cut0 use`](cli.md#use): the film, with the panel of the button at
the top right open on the question. It says who asks and from which folder, and in a few lines what cut0
would do: that the chat hears the owner, that its versions are shown, and how much footage is read in. A place of
very many pictures (1000 or more, or an hour of reading in on this Mac) is left out until it is put back. Under
them stands how long reading in keeps cut0 busy, worked out from the steps that finished on this Mac; where too
little was read in to know, nothing is said. Connect says yes to what is left in, Not now says no. After the yes
the same place says how it stands, how far the footage is read in too.

`GET /api/board/setup?id=s4` (the owner's session) reads the same, and without an `id` every question that waits,
with those said no to in the last week; the press is the owner action [`turn_on`](owner-actions.md).

## What was turned on by itself

With [Claude connected once](../explanation/security.md#claude-connected-once), a chat's new film opens by
itself. A small sheet under the top line says what cut0 took in from its folder, with Undo. Where the chat
also uses footage from outside that folder, the sheet has the one button that reads it in. Closed, it does
not come back. `GET /api/board/setup?project=<id>` (the owner's session) reads the same as `taken`, null when
there is nothing to say; `GET /api/board/claude` says whether Claude is connected: `{program, there, can, on}`,
`can` being false in a trial. `folders` counts the folders that were connected one by one, where Claude is not
connected for all: then the page does not offer the one press, and it stands in Settings, This Mac.

## A film with nothing in it

Where Claude Code is on this Mac and not connected yet, the page with no film has one button, Connect Claude,
and a quiet second way that adds footage by hand. With films there, the same press stands among the chats in
the panel of the button at the top right, which says "Connect your chat" while none is connected.

With no film, or one with no versions, the film has one place, "Your footage". The empty place names
the act that fills it, and a press anywhere on it does it; the corner names the one after that. Until
there is a film, the top line says what cut0 is where the film's name will stand:

| What the reads say | What stands there | The act |
| --- | --- | --- |
| No film, or a film with no footage | One empty place | Add footage: a folder chosen in the Mac's own window (`POST /api/owner/choose-folder`; in the Mac app, the app's) |
| A folder chosen | Its name and its clips counted (`POST /api/owner/count-folder`), or why cut0 does not read it | None: choosing is the yes, and it is sent as `ingest` at once. One cut0 does not take: Add footage again. The first folder makes the film, named after the folder |
| A folder added a moment ago | What the states below say | Beside theirs, `Z` Take out: the `take_out` action, with no question, until he does anything else |
| A folder being looked through | How far it is | None |
| A folder that gave nothing | What went wrong, in cut0's words | Add footage |
| A folder not read because ffmpeg or ffprobe is missing, or where what failed can work now | What is wrong and what fixes it | Try again: `POST /api/owner/try-again` for that folder. While nothing has changed it says "Not tried." |
| Clips, and no chat connected | The clips' pictures, how far the rest is | Connect a chat: the panel of the button at the top right, with Connect Claude or the line to say in a chat |
| A chat connected, no premise | The chat, and when it was last heard from | Say what the film is: `project_premise` |
| A premise, nothing asked | The premise | Ask for a first cut: `ask_agent` about the whole film |

The screen goes on from one to the next by itself. A question an agent asks before anything is cut
comes before these.

Right of the footage stand the rules the film starts with, when there are films before it: those the
owner gave an earlier film alone, waiting for his answer, then those that hold for all his work. One is
open at a time: the moment it came from (a picture from the version it was said of and one from the first that kept it), his
words, how often he said it and since which version it holds, and the answers on their number keys: keep
it for this film, keep it for all his work, change its words, or drop it. `K` keeps all that wait. `Up` and
`Down` go from one to another, and a drop is taken back in its place. Nothing is kept by itself. They wait
until the film has its first version, and after it only where he has answered one.

## Pictures and previews

Every part on the film shows a still of what it plays, and so does each version under the open part
(`POST /api/board/stills`, at most 24 in one call, one call at a time). A still not made yet is asked
for again soon and shown as it comes. One that cannot be made leaves an empty picture.

A preview, which has sound, is made when the owner presses `Space` and never for the whole film at once
(`POST /api/board/preview` with the request the read gives). It plays large, over the film, once
it is made. A preview's address expires, and a fresh one is asked for before it does.

## Keys

At most four commands stand bottom right, on the film two. One that has no room there keeps its key. These keys work in
every view:

| Key | What it does |
| --- | --- |
| `Q`, `E` | The view before or after |
| `J` | Go to the next thing that waits |

On the film:

| Key | On a part | On a version |
| --- | --- | --- |
| `Left`, `Right` | The part before or after | The version before or after |
| `Down`, `Up` | Open it, then to its versions | Back to the part |
| `Return` | Open it, then the shots of what it plays | The version's shots |
| `Esc` | Close it | Close the part |
| `Space` | Play or pause | Play or pause |
| `U` | | Use this version |
| `V` | | Verdict |
| `N` | New version | New version |
| `/` | Ask: about the part that is open, else in the panel of your chats | Ask |
| `L`, `A` | Open Library, open your chats | The same |

While a question waits on what is in hand, its own keys stand there instead (see [What waits for the
owner](#what-waits-for-the-owner)). Everything a key does, a press with the pointer does too. While a field is open, `Return` sends what is typed and `Esc` closes it.

In the other views `Up` and `Down` go through the groups, `Left` and `Right` through what is in the
group. `Esc` ends what is open there, then goes back to the film. Each view's own keys stand bottom
right. In Review, `Space` plays what a finding is about: the one place, then the other.

The arrow keys reach every part, version and shot; `Tab` goes through the buttons. With Reduce motion
on, nothing on the film moves: it stands at once where it goes.

## Typeface

The board sets its words in Inter 4.1 (`src/board/fonts/InterVariable.woff2`, one variable file with
weights 100 to 900 and the Inter Display optical sizes), from https://github.com/rsms/inter, under the
SIL Open Font License 1.1 (`src/board/fonts/OFL.txt`). The daemon serves the font with the page; the
system face stands in while it loads.
