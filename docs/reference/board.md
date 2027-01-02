# The board

The board is the owner's screen, served by the daemon on `http://localhost:<port>`. It shows one film
on four pages and changes by itself as agents work. It reads the story (`/api/board/story`, see
[HTTP API](http-api.md#board-routes-get-board-origin-session)) and the owner's live stream, and writes
through the owner's begin and finish (a passkey signs when one is enrolled).

The [films that are open](#the-films-that-are-open) stand top left, the names of the pages at the right, with the one in front on a filled
bar, and at the far right one button: [what your chats need and do](#the-button-at-the-top-right). `Q` and `E` step to the
page before and after it, and a press on a name opens it. On a phone the names stand along the foot. The keys that
apply now stand bottom right, each with what it does, and each can be pressed there too.

## The films that are open

Each film you open has a tab, in the order you opened them, with a small picture and its name. All Films stands before
them and "+", a new film, after them. A press brings a film to the front as you left it: on the page it was on, its cut at the second you
stood at, with the note you had begun. What changed meanwhile comes a moment later. The films with a tab are read ahead soon after the
start, and one that was not read yet says Opening for as long as that takes.

| On a tab | What it says or does |
| --- | --- |
| "2 working", "asks you" | What goes on in a film that is not in front: so many agents work in it now, or something waits for you. |
| The star | Keep First: the film stands first and cannot be closed until you press it again. |
| × | Closes the tab, never the film. The one at its right comes to the front, else the one at its left, else All Films. A press with the middle button does it too. |

A tab is as wide as what it shows. Where there is less room, what the films do and the end of a long name in front give way first,
then the words at All Films, then the names, then the star and the × in front, which come under the pointer, then the last tabs:
"3 More" leads to All Films. Which films are open is kept in this browser. On a phone there are no tabs: the film's name stands
there alone, and a press on it opens what is known of the whole film, with all films under it.

All Films has two pages. Films has all of them as cards, the one worked on last first: what its newest version looks
like, its length or how many chats work on it now, and a blue dot where something waits for the owner. The arrows go from
card to card, and `Return` or a press opens that film. "New Film" after them begins one: nothing is made until footage is
added, and `Esc` goes back. A film chosen there opens on Film, or on Story where nothing is cut yet and there is a story
to tell. A film with no footage and no version has no card. Taste has [what you liked and what you turned down](../how-to/keep-and-lock.md#on-the-page-taste)
in all of them.

## The four pages

| Page | What it shows |
| --- | --- |
| Story | [How the film can be told](#the-story-page): the ways to tell it side by side, the one in hand as a line through its pictures, and everything that happened in the footage. |
| Ideas | [Every movie an agent sent you in a chat](#the-ideas-page), by the part of the film and the idea it tries, with what you said of it. It stands in the place of Story once there is one, and Story beside it only where a story was told. |
| Film | Once a cut was sent, [that cut](#the-cut-on-the-film-page). Before anything is made, [the footage and the story](#before-there-is-a-cut). With versions and no cut yet, and with `P`, the film in order: each part a card with its name and how long it plays, or what waits there. Press a part and its other versions open under it, with one card that says what is known of the version in hand. |
| Footage | What was filmed: every clip, who and what is in it, and which techniques are in it. |
| Settings | What you can set, the rules your films keep to, and what was learned from your notes. |

Footage and Settings are laid out alike: the headings at the left, what the open one holds in the middle, and the
one you chose at the right. On a phone they come one after the other, and the line at the top goes back.

| Heading in Footage | What it holds |
| --- | --- |
| Clips | Every clip. The one in hand stands large, with its moments and facts, and under them up to three [links](../explanation/media.md#links-between-moments): what it goes with elsewhere and why. A press goes to that second. Story has the same under the one in hand |
| People, Things, Places | Who and what was filmed: those in the film with how long each is on the screen, then those not used. One in hand says in how many clips it is and in which parts of the film, and a press on the number shows the clips |
| Said, Sound, Taken | The clips by what is said, by what is heard with the songs the film plays, and by when and where they were taken |
| Techniques | Where each editing technique stands in the film, as the picture of the shot it stands on, with how many places; then those that only other versions have. With nothing cut yet, those found in the footage. The one in hand says what it is, or what cut0 measured there once you know it, plays with it and without it, and opens how it is done and where to try it |

The clip in hand is called what you called it, else what an agent wrote that happens in it, else what is in it, else its number. Under that stand at most
eight rows, each a word and what it says: People, Said, Sound, In Film, Watched, Filmed, Camera and File, and only those with something
to say. A sound the Mac was not sure of is left out, and a line that is not heard clearly says Unsure or Not Measured beside it. Watched
says whether anybody saw it move: Yes, In part, By you, or Not yet, when it is described from stills alone. `F` adds more of what is said
and what is in view. A clip longer than eight seconds has its moments as small pictures under its name.

Beside the number of clips on the top line stands how many of them were watched. An agent hears more exactly [how well the footage is
known](../explanation/media.md#how-well-footage-is-known).

The field at the top takes one plain sentence, whichever heading is open, with all of it together: what is seen, said
and heard, who, where, when, how it moves, and what is not used yet ([how it is
read](../explanation/media.md#asking-the-footage)). A file's name, your own words about a clip and a song's parts are
found there too. What was found stands as pictures of the moment itself, the best first, and larger where there are at
most six. The one in hand says at which seconds it was found, or that it is the whole clip, and why, in a line, and
plays from there. Where fewer than five fit all of the sentence, what comes close stands in a group of its own under
them ("These come close."), each with what it lacks under its picture in place of its name. Where none fits, one press
asks again without a piece of it ("3 would fit without "at night""), when it was before what it is of, and a piece that
no clip has is named, or that it can be heard and not seen, as rain is. A piece that could not be looked for is named over the pictures with the reason.

With a clip that was found in hand, `A` or "Tell your agent" opens a card with one question, where in the film this moment
could go; `Return` sends it, and what you type is sent instead of it. The moment goes with it (`ask_agent`, with its
`cut0://range` address in the text). What came of it stands under the clip: who hears it, then the answer with the button
"Put There", which goes to the agent that answered, with the moment and the address of that answer. The answer stays,
with the wait under it, and once the agent has made a version with the clip (`propose` with `answers_asks`) one line says
which, of which part, and whether the film plays it, and opens it on the film. A version alone leaves the clip not used:
it is used once you choose that version. With Techniques open the field searches those.

| Heading in Settings | What it holds |
| --- | --- |
| General, Permissions, Runs | The film's title, its Final Cut projects and its clips, and Appearance: System, Light or Dark, for every film on this device. What agents may do, and what runs may cost |
| Folders | The folders of footage, those followed for versions, and those of Claude Code |
| Analysed | How much of the footage was analysed for each thing, and how right cut0 is about the faces it took for strangers |
| Chats, This Mac | What is set once for each chat, and for this computer |
| Suggested, My Rules, Film Rules | The rules that wait for your yes or no, those that hold for all your films, and those of this one. One waits when an agent suggests it, when you ask for the same again and again, or when you [said once how you always want it](../how-to/notes-from-chat.md#when-you-say-how-you-always-want-it) |
| Learned | The moments you liked and turned down, each beside [what stands there now](../how-to/work-folders.md#lists-of-what-you-liked-and-what-you-turned-down), what you [keep for all your films](../how-to/keep-and-lock.md#keep-something-you-like-for-all-your-films), and what came out of your notes |

Review, with what agents noted, what the checks found and how the film stands in Final Cut Pro, belongs to the film: it
opens from the menu under the name of the cut, with `R` on the parts where there is no cut yet, and by its
[address](#addresses).

## The Story page

[Several ways to tell a film](../explanation/stories.md) stand at the top, each with what it does to who watches. Under them
the one in hand is a line through its pictures: higher where it goes well for the people in it, lower where it goes wrong,
what each is for under it, and over the line what the whole costs ("But ..."): what you keep and it leaves out, what a move did to what sets
something up, and what your agent says is lost by it. A dotted line joins the one in hand to what
it sets up, or what it answers. Below left is everything that happened, a row for each day, pale where the story leaves
it out; below right the one in hand, with why it stands there.

| What | How |
| --- | --- |
| Take another story in hand | Press it, or `1` to `9` |
| Go along it | Press a picture, or `Left` and `Right`; `Up` and `Down` go by the time it happened |
| Play it roughly, from the one in hand | The picture, or `Space` |
| Move one | Drag it along the line, or `Shift` with `Left` or `Right` |
| Say how well it goes there | Drag it up or down, or `Shift` with `Up` or `Down` |
| Say what it is for | Press the words under it, or `Return` |
| Put one in, take one out | Drag it onto the line or off it, or the button beside the field; `Return`, `Backspace` |
| Put another in its place | One of the pictures under "Instead" |
| Take other seconds of it | "17 clips", or `C`: every clip of it, and "Use This One" |
| Take a step back | `Z` |
| Hear theirs and yours at a place | "Play yours, then ...", or `B` |
| Hear a technique with and without | Press its sentence, or `T`. Where they had it in another film of theirs, both play one after the other |
| Begin one from nothing | "Start Story", then press what happened in the order you want |
| Put a title, a line or a name right | Press the words, type, `Return`; emptied, what was there before stands again. A name is given once and stands in the whole film |
| Find one | `/` and a word: what was not found goes pale |
| Say something to your agent about it | The field at the right |
| Have it cut | "Make This One" |
| See it once it was cut | "Watch Cut 3", in the place of that button |

The first change makes a story called "Yours" beside the agent's, and the agent's stays. A place where nobody said how well
it goes stands as high as the same thing stands in another story, else on the way between the two beside it. What you keep has a heart on its
picture and what you turned down a cross. In a story of yours a place where no agent said why it is there says what such
a place does for a story (the opening, the turning point, the low point, the climax, the last image), and a press on the
word names it so.

The story of the newest cut stands there too: it is what the film is now, and one thing
can stand in it twice, each at a place of its own. A cut that was made of one of the stories (`laid_from`) is not there a second time: that
story says "made: Cut 3". Where the cut has less in it or more, it stands beside that story and says what. Once most of either is not in the other, the
story is not what was made any more. Change it after that, and it is to be made again, with the cut beside it as it was. While an agent looks at the footage, the pictures it looks at stand
out and get their titles as it writes them. What you hold back shows no picture, and nothing of it can be told to an agent.

## The Ideas page

A film is made in tries. Each movie you were sent for a part of it stands here, and plays. At the left are the parts, with how many
tries each has. In the middle stand the tries of the one in front: those of one idea side by side under its name, in the order they came,
and an idea that came out of a try of another one under that try, with a line from one to the other. A line says that and nothing
else. What you liked stands in strong letters, what you turned down is paler, and what an agent is about to make stands at the end as Next,
in its own sentence, before it is made.

The one in hand is at the right: it plays, with all you said of it, each with its time, and the words it was sent with. Liked and Turned
Down say how you took it. What an agent read in your words says so beside them, and your own press holds. A second press takes it back. In the
field at the foot you say something of it now: it is kept with this try, and an agent is told which movie it is about.

`F` shows everything of the part at once, and once more brings it back to full size. Drag the ground to move it, or scroll. With
two fingers it gets larger and smaller. On a phone the ideas stand under one another, and the one you press comes in front.

The list is a file in the film's folder, `cut0.tries.json`, which [cut0 kit shown](cli.md#kit-shown) writes. It is yours, like the movies it names.
Nothing of it is in cut0's log but what you press or write here.

## Before there is a cut

With footage there and nothing made from it, the Film page has the same two places as the page with a cut, so that
nothing moves when the first one comes.

Where the film will play are the clips, as many as fit. A press plays one there, the arrows go to the next, `Space` plays
and stops, and `Esc` goes back to all of them. Over them stands how much footage there is, how far it is read in, and
what an agent does with it now, in its own words. A press on how much there is opens Footage.

Beside it is the story, typed where it stands: what the film is about, its parts in order with what each is for, and its
songs, each with the part it is for. `Return` saves a line and goes to the next one. A part is dragged by its dot, or
moved with `Option` and the arrows. The cross at the end of a line takes a part or a song out, and "Put back" in its
place undoes that. How a part or a song should feel, and how long a song is, is there while you are in it. The songs in
the footage are offered as you type, and any other can be written. Every line is kept in the browser until cut0 has it.
Where cut0 does not answer, the page says so and saves it later. The sentence is the film's premise
(`project_premise`), and the parts and songs are the film's story plan (`story_plan`, `cut0://story-plan/<project>`),
which agents read and cannot write over once the owner has saved it. What an agent proposed says whose it is until "Use
this story" is pressed or a line of it is changed.

At the foot is the one thing to do next: a question to answer, a story to take, a chat to connect, or a field that tells
your chat what to make, with what you asked last above it. `J` does it too. With films before this one, a row under the
songs opens [the rules they gave](#a-film-with-nothing-in-it).

The first cut takes its place without a reload, with what you were typing. From then on a press on the film's sentence
in Story opens the story to be written, and `Esc` goes back to the cut. On a phone the story comes first.

## The cut on the Film page

Once an agent has sent a cut, the Film page is that cut, with its story and your comments beside it.

Story is the film's parts in order, each with what it does in the film and why it is there. As the film plays, the part
it is in opens and says why the shot on screen is there: as much of the reason as can be read while the shot plays, and
all of it when you stop. Where a technique happens, such as a held shot or a sound that goes on after its picture, its
name stands on the picture for a moment, and beside it is what that is. Press the name and that place plays. With and
Without stand on the picture: Without plays the same seconds with that one thing taken away, and you can go from one to
the other while it plays. One sentence says what it is and what it is for, and while it plays without it, what is lost
there. Under it is why it works there: what cut0 measured, and what your agent said of the shot, in its own words. How to do it
opens the steps in Final Cut Pro. Where to try it plays a place in your film where the same thing could work, and Make a
version asks your agent for it: a version beside this one, and the cut stays as it is. Then it says who hears it. The arrows play the other places of it, and `Esc` goes
back to the story. Once you met a technique, in this film or another, its name is enough. See
[Techniques](techniques.md#with-it-and-without-it). A press on a part goes there, and a press on Story opens all parts, as they stand before it begins and at the end. Where nobody said
why anything is there and nothing was measured, there is no Story, and the comments stand alone.

Over the parts the shape of the whole film is drawn: how strong it is all along it, by how fast it is cut, how much moves
and how loud it is, each against the rest of this film. "Peak" stands where all of that comes together, and the longest
stretch where nothing new comes is left empty, with how long it is. The songs lie under it, thicker where they are
louder, each with as much of its name as there is room for: the pointer on one, or a press on a phone, says all of it.
All of it is measured. A press on it plays from there, and on one of the two words a sentence under the drawing says
what was measured, until the film has left that place. None of it is a judgement: nothing new for 0:48 may be what the
film is for. Where cut0 knows no shot, such as credits that no list names, nothing is drawn and nothing is said. A film
that is too short, or that is the same all through, has less of this or none of it. The list is there at once, and the
drawing comes into the room that is kept for it. [How it is measured](film-shape.md).

The list under it is what your agent told, or you: the line at its foot says who wrote it, and with which cut. Before
the film plays each part is its name and its sentence, in two lines at the most: a longer one ends at the last comma,
semicolon or full stop that fits, and where it has none, after a word, with dots. A part without a sentence has what it
is for in a word, or its name alone, and your agent is asked for the sentence when it sends a cut. The part the film is
in says all of it, with what it sets up and when that comes back, joined by an arc under the drawing. A press on a part goes there and
opens it. A press on such a line plays it, and on the time in it where it comes back. What is set up and never comes
back, or came back in a cut before this one and does not in this one, stands there before you play it too.

In either one you can stop anywhere, type, and `Return` sends the comment to your agents with the time it was made at. A
press on a comment goes to its time. The heart, or `L`, likes the shot that is there, and again takes the like off. A
liked shot that a later cut lost stands first in the comments as "Missing", with its picture and where it was, and a
press goes there. While a version plays the heart likes the shot of that version. Your agents read it as liked, with the
version and its part, and it stands in the comments of that version. No cut is said to miss it before one has had it.

While the film stands still in a shot you like, Keep for All Films stands over the field. One press keeps it
[for all your films](../how-to/keep-and-lock.md#keep-something-you-like-for-all-your-films), and the line there then says what went along,
with Take Back beside it. A guide your agent writes later goes along with Add Guide, and a newer one with Update Guide.

Under the picture all of the cut lies in one strip, each part under its name and each shot as long as it plays, with a
mark where you commented or liked. The arrows go from shot to shot, and the story then says why your agent put that shot
there; press the reason to read all of a long one. Beside the comments that line stands over the picture. The cuts
before this one are under its name, with what the next one takes over them: a press plays one from the part and the moment
you are at, and `Esc` goes back to the newest in the same way. A cut sent while the page is open takes its place at once,
unless you had begun with the one before: then a line says that it is here, and a press goes to it, at the same part and
moment. Where it has the version you have in hand and stopped at, you are in it already.

<a id="first-minute"></a>**First Minute.** Beside the name of the newest cut, where it is over 1:15 long or is the first minute alone, stand Yes and No. A press on
First Minute plays it. Your answer is blue, and a second press takes it back. After your yes it is not asked again, until something in the first minute is another;
till then an agent that wants to send you the whole film [hears that the first minute goes first](change-a-cut.md#small-first).

<a id="warnings"></a>**Warnings.** Beside the name of the cut stands how many things speak against it, where any do. A press opens them, four lines at most: what of it
you said no to or were not sure about, how many shots have no cause given, which clip comes back again and again within seconds, and how many are from clips never seen in motion, with how many of those nobody looked at. A press on a line says
where, and a press on a place goes there. In the newest cut a moment you had taken out before and that is back stands there first, with what you said of it then,
unless you were told why. A no to a whole film counts against a later one that is mostly the same. Once it stands at one place of that film, or with the
reason of others, on the page [Taste](../explanation/story-records.md#taste), it is about that and not about every shot. The agent heard the same [before it made the cut](change-a-cut.md#before-it-is-made). The version in
hand has the same lines under its name, every other one the first of them.

Beside each part's name stands how many versions of it there are; a press there, or on Versions beside the picture, opens
those of the part you are at, the newest first, whatever became of each since. The dots on one line down the left are what
the film had; what your agents made of a version is joined to that version. Each has its name, which is what you call it when
you talk to your agent: the one its maker gave it, else which one the film had, "The first one". Beside the name stands what
it is just now: "In the film", "In the Next Cut", or "Being Made" from when your agent has begun with it. Under it is why it
was made, in its maker's words. One is open, the one that plays: with what you asked for, all of why, and what differs from the one it
came from. Where nobody said why, what differs stands there. Of many versions the newest are shown, and a press shows ten
older ones; the one in the film stays in view.

A press plays a version in the place of the part, and the comments are then about it. Its own shots hang under the part in
the strip; where some of them are not in the film, those that are are pale; a press on one plays from there. The up and down arrows go through the
versions and left and right through the shots. `C`, or the button with two arrows on the picture, goes to the version it came
from at the same moment, and back. The arrow before its name, or `Esc`, goes back to the film. A version of which there is no
movie is made to play when you press it: cut0 makes one on this Mac from the clips its list names, which takes about as long
as the version plays, and keeps it. A clip that is not on this Mac is black there and is named; where none of them is, that is
said instead.

A press on the round at the end of a version puts it in the next cut, and it is ticked for as long as it is. That tells your
agents, and nothing is recut by the press itself: a line over the field says who does it and how far that is, "Your agent takes
Quieter in the next cut.", each time you are at that part, until the cut is there. The same press again, or one on the round of
the one in the film, takes it back, and nothing is lost.

What you write in the field goes to your agent, and the same line says what comes of it: "Sent to your agent.", "Your agent has
it." once a chat was told, "Your agent is making Quieter.", and then that it is here, which a press opens. Where no chat is
connected to the film it says that instead.

A version made while the page is open comes into the list by itself. On a phone the version in hand stays over the field,
however far down the list it stands, so that its reason and its round are there while you watch it.

`P` goes to the parts, where the film has them, and `Esc` comes back. On a phone the same stands one under another, with the
field at the foot of the screen.

Over the picture are Play and the sound at the left, how fast it plays and the full screen at the right. Point at the
sound for how loud it is, and press the speed for the others. How loud and how fast stay as you set them, in that
browser. On an iPhone the loudness is the phone's own, so there the sound is only on or off.
## Parts, versions and shots

A part is a stretch of the film, and its versions are the ways agents have cut it. The card of a part shows
what it plays now. A press on it, `Return` or `Down` opens it; a press beside the cards or `Esc` closes it.
The other rows of the film then fold to a small picture and the name, so the whole film stays in view.

With a part open, `Return` or "Shots" opens the shots of the version in hand, or of the one in the film. This is a place inside Film:
every shot as a picture, the film's parts with their versions at the left, and the shots a version lost
beside those it has. `Esc` goes back to the film.

## Techniques in the film

They stand in Footage, under Techniques. `Space` plays the shot a technique stands on, in its version and with its
sound; a J-cut starts where the sound of it comes in. Where the newest cut has it on that shot, one switch plays it with
the technique and without it. "How To" and "Where to Try" each open on a press; see
[Techniques](techniques.md#with-it-and-without-it). `Return` goes through its places, the film's first, and `A` asks
your agents for it in another place.

A technique that stands nowhere in the film is not listed. The field, or `/`, finds it by its name, by another name it
has, or by what it is.

## The film as a file

| File | Where it stands |
| --- | --- |
| The whole film as one movie | Movie File, bottom right on the page Film, or `M`. "Make Movie File" makes it. While it is being made the line says how far it is and what it is making, with "Stop". If a part is not ready, the line names the part, the reason and what can be done. The finished file stands there by its name, and a press on the name downloads it. See [Make the film file](../how-to/film-file.md). |
| A version for Final Cut Pro | On the version, "Download": the file a chat wrote for it. |

## Addresses

| Address | What it opens |
| --- | --- |
| `/` | The film last looked at in this browser, else the one last worked on that has footage in it |
| `/?project=<id>` | That film |
| `/?new=1` | The screen that asks for the footage of a new film |
| `/?view=footage`, `/?view=settings` | That page |
| `/?project=<id>&view=settings&at=permissions` | What agents may read of that film: an agent that asks for a permission gives this address |
| `/?view=review`, `/?view=story-plan` | Review, and the story to be written, which belong to Film |
| `/?view=library`, `/?view=breakdown`, `/?view=techniques` | The pages of before: Footage, at Clips, People or Techniques |
| `/#/p/<id>` | What an agent posted, at the part it is about |
| `/#/x/<id>` | The version an exported file is of, with its Download |
| `/#/part/<id>` | That part, open. The page keeps it in the address while a part is open |

Where the Mac app is, agents get the same places as addresses that open in the app, and give those to the person. Each one
only shows something. None changes a setting.

| Address | What it opens in the app |
| --- | --- |
| `cut0://at/<film>` | That film |
| `cut0://at/<film>/<view>/<at>` | A page of it, and a place on that page: `cut0://at/island-trip/settings/permissions` |
| `cut0://see/<ids>`, `cut0://p/<id>`, `cut0://x/<id>` | The versions, the post or the file with those ids |
| `cut0://open` | The app |

A browser that is not signed in offers "Open In App" first where the app is there, and "Sign In" below it.

## What the owner can do

| Act | How | Owner op |
| --- | --- | --- |
| Put a version in the film | `U` on the version | `story_pick`, or `run_pick` for a version a run made |
| Say what a version is worth | `V` on the version, then `1` to `4`, and a reason if wanted | `verdict` |
| Ask for a new version | `N` on the part or the version, then what it should do differently | `version` |
| Ask about what is in hand | `/`, then `Tab` chooses who is asked | `ask_agent`, or a run of cut0's own agent |
| Keep a shot, or let it go | `K` on the shot | `keep` |
| Say yes to a clip a chat showed, or take that back | `Y` on the clip, or on several (`S`) | `keep` with `moment` |
| Say no to one, or that he is not sure, or take that back | `N` or `U` on the clip, or on several | `precedent` |
| Lock a version, or unlock it | `K` in the shots with no shot chosen | `lock` |
| Ask for a lost shot back | `B` on the lost shot | `ask_agent` with `shot_back` |
| Make the film's movie file | "Make Movie File" on the film | `POST /api/owner/deliver/make` |
| Name a person or a clip | `R` in Footage | `name_person`, `asset_label` |
| Give a person the letter agents call them by | `R` on the person, then the letter | `name_person` with `letter` |
| Answer a question about a clip, skip it, or take that back | "4 Questions" in the panel or on Footage | `clip_answer` |
| Set when a clip was filmed, keep the time its camera wrote, or take that back | Footage, under the clip in hand (F) | `camera_clock` |
| Check whether strangers are strangers | "Strangers" in Settings, Analysed | `face_precision` |
| Hold a clip back from every agent, or let it go | `H` in Footage | `hold`, `release` |
| Look at a held clip, whose pictures cut0 does not show | `O` in Footage | `POST /api/owner/show-in-finder` |
| Close, verify or reopen a note | `A`, `V` or `O` in Review | `note_status`, `note_verify`, `note_reopen` |
| Say a finding is fine as it is, or bring it back | `F` in Review | `finding_fine` |
| Ask for a technique in another place | `A` on it in Footage, Techniques | `ask_agent` |
| Make, change or drop a rule | `N` in Settings, or `Return` on the rule | `rule` |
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
| This Mac is almost full. Storage | At the pace of the last day there is no room left within a day, or less than 10 GB are free. It stands after all the others. Storage opens Settings, This Mac, where "Storage" says what takes the room. |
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
| Sign in with a link | The last way, and the only one where cut0 may open no window: Copy Command copies the whole line for Terminal that prints a [one-time link](cli.md#board-link), and Show Command shows it. Back goes to the first way, where there is another; where the Mac app is, Open In App stands there. |
| cut0 is not running, cut0 is busy, cut0 is starting | Nothing answers, with how this cut0 is started again: by itself where it is the Mac's service, else the whole line for Terminal, as it was when this browser was last signed in; it takes the call and says nothing; it still reads its log, with how much of it is read, in percent. |
| The page could not open, The film could not open | cut0 answered with a refusal, and its reason where it gave one. |
| There is no page here | The address names no page of cut0's. |
| This question is gone, This is no longer here | What a link of an agent's named is not in cut0 any more. |

A browser stays signed in for 30 days from the last time it opened cut0, through restarts and updates. Settings,
This Mac, This Browser: Sign Out.

## The versions of a part

The versions of the open part hang under it on lines. The newest four stand first, then one card with how many
older ones there are; a press on it opens them all in the same place. Only the others stand there: the part's own
card is the version in the film, and says so at its end ("In the Film Now, v3").

- **Its name** is what it does: the `line` of its file, else its `direction`, else the words of its own name
  without the part's ("Harbour v2 slower" is "Slower"), else what cut0 measures against
  the version in the film, such as "4 shots fewer, 12 s shorter, music from the start"
  (`/api/board/shots/against` in the [HTTP API](http-api.md)). Its number stands small at the end. Of two in a
  row with the same words the later one says under them what changed since the one before.
- **At its end** stands what is news about it, and only then: what waits there, what it lost of what the owner
  keeps, "Working Now", or "New" since the owner last looked.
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
is what can be done: "Use This Version", "Play", "Shots", "Download". The blue line goes to the version in the film
and moves with "Use This Version".

"Play" or `Space` plays the version large; the name, the place and the length stand over it. While it plays, the
question that is open on it stays beside it. Left and Right play the version beside it. A version with no movie yet is
made first, and the button says "Plays once it is made" until it plays.

## What the owner said

What the owner said in words stands where it belongs, newest first, the words alone (`/api/board/said` in the
[HTTP API](http-api.md)): what was asked of the agents, notes, answers, comments, and words kept as words.

- **A part.** "You said" on the version in the film: the newest, then "and 4 more", which opens all of them
  in the same card, each with its day. `Esc` closes them.
- **A version.** What was said of that version, and the verdict on it with its words ("Drop. Too long."). Where it
  became something learned, a press opens that in Settings, Learned.
- **A shot.** "You said" at that shot in Shots, in every version that plays it.
- **The film.** Under Movie File, with what the film is about.

An answer stands under the question it answers. The last thing asked of a part and its answer stand in the
small panel `/` opens.

## What waits for the owner

While something waits for the owner, the command row names the next one first: `J`, the
act and the part's name, for example "Answer Harbour". It never shows a number and nothing opens by
itself. `J`, or a press on it, goes there from any view: the part opens, and the question stands in the card of
the version it is about. Who asks and when stand over it, the answers under it on 1, 2, 3, the last "In your own
words". After an
answer nothing moves: the answer stands where the question was, and the corner names the next thing.
Under an answer to a question an agent posted stands `C`, "Change Answer": the question comes back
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
[the button at the top right](#the-button-at-the-top-right), one at a time. The same place says "Not in the Film" of a part that plays nothing, while other parts are in the film.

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
| A rule an agent suggests | `/api/board/rules/waiting` | `rule`; read in Settings, which opens at it, or behind the button at the top right |

What an agent has stopped for (a held version, a run at its plan or its pick) comes first, then the
oldest, then what a new version broke, then a suggested rule, since nothing waits on one. A version is
offered once: its kept shots first, its lock when they are settled. It is not offered while a shot it
lost is asked back, nor after the owner gave it a verdict or chose it. A version he chose plays
as he chose it when its file is saved again, so it says "Kept shot gone" only when the
film lost the shot (`in_film` in `/api/board/keeps`), and nothing when cut0 cannot tell. A question asked before the version now
in the film, about a version since replaced, or before the last two cuts were sent, is read at its part and not offered. A question with
no asker or no time on record is not shown. Other posts open by their address (`/#/p/<id>`) and take a
`comment`.

## The button at the top right

Every page has it in the same place, and `A` presses it. It says the most important thing that is true:

| It says | When |
| --- | --- |
| Connect your chat | A chat waits to be connected |
| Reconnect your chat | One that was connected to this film does not hear you any more |
| 2 questions | Questions, versions and plans wait for an answer |
| 3 working | Chats are at work |
| Ask | None of these |

It opens one panel over the page, and what is behind steps back. `Esc`, `A` or a press outside closes it, on a
phone the sign in its corner too, and the page is as it was.

The panel holds one thing at a time:

- **A question**, while one waits: who asks and when, the picture it is about, the question, and its answers as
  buttons that say what they mean. Two chats that ask the same ask it once, and the answer goes to both. The field
  under it takes your own words. Later goes on to the next one, and it
  still waits. A connection that waits stands first, and is answered here too. A rule an agent suggests is no
  question: it is in Settings, under Suggested.
- **Who works now**, with the field, when nothing waits.
- **Your chats**, from Settings, Chats, Connect Chat, and by itself while no chat hears you. One row each, those
  at work first: the part it works on as a picture, its name, what it does in its own words, and since when. A
  press opens the row: its last steps, then Show it in the film and Ask, with Stop for what cut0 started
  itself, and Chat Settings, where its switches and Disconnect are. One that does not hear you says Not
  connected and carries Reconnect, or Connect when it never was.
  Under them Done today, one line of counts; a press opens what was made, newest first.
- **The field.** `/` goes to it from any page. It asks or says what to change, about the part that is open on
  the film, and says at its right who gets it; a press there chooses another chat. What came back stands over it.
- **A moment you found in Footage**, from `A` while it is in hand: its name and seconds, one question that goes at a
  press, and the field. Nothing else stands there.

With cut0 not answering, what stood there last stays, with the time it is from, and nothing can be pressed.

`GET /api/board/agent-work` (see [HTTP API](http-api.md)) gives the chats, and whose question each thing
that waits is. A chat's sentence is the step it marked in its own list or wrote down with
`lane_checkpoint`; without one, the title of the newest agent it started. No line of the log stands for it.
While cut0 itself measures picture and sound for new clips it stands among those who work, as `cut0`, with how many
are left, and that it still finds the clips of a new folder; when it waits it says why: this Mac is short of memory, or
busier than the limit you gave cut0. Where other programs use nearly all of this Mac it says that it takes longer.

## Questions about clips

What cut0 cannot know of a clip it asks you ([What only you can tell](../explanation/happenings.md#what-only-you-can-tell)). The panel
and the top line of Footage say how many, for example 4 Questions. Nothing opens by itself. A press starts them, one after another:

- The clip plays beside the question, on a phone above it, from a second before to a second after, with sound. A press on it plays it again. Next Clip goes on
  where one question is about several.
- An answer is one press, or a few words of your own and Return. A guess says that it is one. `1` to `3` press the answers, `Space` plays.
- Skip puts it away until something new is known. Previous shows what you said, to change it or to Take Back. Not Now or `Esc` leaves
  the rest open.

In Footage the answers stand under the clip's name, with Change and Take Back. The act is `clip_answer`.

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
itself once that is done, in this tab or another. So does an address of a page of a film, and of a place on
it: signing in with a link of one use, which is another address, comes back to it.

While its files are still on their way, and while cut0 is busy or starting, cut0's name stands in the middle, with the film
in its 0 running, and under it one technique by name with a sentence that says what it is, another every six seconds. The page goes on by itself. After
three seconds it says that cut0 is busy, and after twelve it offers Reload and, where the app is there, Open In App. None of that waits for a script.

`/?shown=<id>` is the address `show_footage` gives: the clips it showed, in its order, small in a row at the foot, and the one in
hand large on the left. `Left` and `Right` go through them. `Space` plays its chosen seconds, `W` the whole clip, with those seconds
marked on the line under the picture. On the right stand its name, then its number, seconds and day in one line, then what is known of
it, each in a row where there is something to say: Seen and Reaction (what the agent wrote), In Film (the part and the time, "Other
Seconds Only", "No", or "Unknown" where some of the film cannot be read), Said, Loud, Sound, Reason, and Note (his words). Under them are
Yes, No, Not Sure and a field for a note: `Y`, `N`, `U` and `/`, for one clip or for several at once with `S`, before there is any cut
([what each does](../how-to/keep-and-lock.md#a-clip-before-there-is-a-cut)). A version that was shown is only played there.

## Turning cut0 on for a folder

`/#/see/s4` opens what an agent asked for with [`cut0 use`](cli.md#use): the film, with the panel of the button at
the top right open on the question. It says who asks and from which folder, and in one sentence what a yes
means: the chat hears the owner, and its versions are shown. Under it each choice is a row with a switch: how much
footage is read in, with how long that keeps cut0 busy, worked out from the steps that finished on this Mac (where too
little was read in to know, nothing is said), and what people say in it, which leaves this Mac and is off until it is
turned on. A place of very many pictures (1000 or more, or an hour of reading in on this Mac) has a row of its own and
is off at first too. Connect says yes to what is on, Not now says no. After the yes
the same place says how it stands, how far the footage is read in too.

Changes to the films themselves, asked with [`cut0 films propose`](cli.md#films), open the same way. Each change is a row
with what it does and its switch, and one that cannot be done now says why and has none. Make Changes does those that are on. When something
changed since it was asked nothing is done, and the page shows how it is now. After it each row says what came of it, with
Undo, which the row Films Changed in the panel opens for a day.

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
the panel of the button at the top right, which says "Connect Chat" while none is connected.

With no film, or one with no footage, the film has one place, "Your footage". The empty place names
the act that fills it, and a press anywhere on it does it; the corner names the one after that. Until
there is a film, the top line says what cut0 is where the film's name will stand:

| What the reads say | What stands there | The act |
| --- | --- | --- |
| No film, or a film with no footage | One empty place | Add footage: a folder chosen in the Mac's own window (`POST /api/owner/choose-folder`; in the Mac app, the app's) |
| A folder chosen | Its name and its clips counted (`POST /api/owner/count-folder`), or why cut0 does not read it | None: choosing is the yes, and it is sent as `ingest` at once. One cut0 does not take: Add Footage again. The first folder makes the film, named after the folder |
| A folder added a moment ago | What the states below say | Beside theirs, `Z` Take out: the `take_out` action, with no question, until he does anything else |
| A folder being looked through | How far it is | None |
| A folder that gave nothing | What went wrong, in cut0's words | Add footage |
| A folder not read because ffmpeg or ffprobe is missing, or where what failed can work now | What is wrong and what fixes it | Try again: `POST /api/owner/try-again` for that folder. While nothing has changed it says "Not tried." |

With the first clip in it is [the page before a cut](#before-there-is-a-cut).

The screen goes on from one to the next by itself. A question an agent asks before anything is cut
comes before these.

A film begins free. When there are films before it, their rules are one closed line with how many there are: right of the
empty place, and once there is footage as a row under the story. Opened, they are those the
owner gave an earlier film alone, waiting for his answer, then those that hold for all his work. One is
open at a time: the moment it came from (a picture from the version it was said of and one from the first that kept it), his
words, how often he said it and since which version it holds, and the answers on their number keys: keep
it for this film, keep it for all his work, change its words, or drop it. A rule he only said in a chat is checked
from the moment he keeps it; one that stands already and nothing checks yet has Add Check. `K` keeps all that wait. `Up` and
`Down` go from one to another, and a drop is taken back in its place. Nothing is kept by itself. They wait
until the film has its first version, and after it only where he has answered one.

## Pictures and previews

Every part on the film shows a still of what it plays, and so does each version under the open part
(`POST /api/board/stills`, at most 24 in one call, one call at a time). A still not made yet is asked
for again soon and shown as it comes. One that cannot be made leaves an empty picture.

A preview, which has sound, is made when the owner presses `Space` and never for the whole film at once
(`POST /api/board/preview` with the request the read gives). It plays large, over the film, once
it is made. A preview's address expires, and a fresh one is asked for before it does.

## While cut0 has not answered yet

Every press is answered within 100 ms, whatever cut0 is doing. One module holds that for every page
(`src/board/answered.js`): what is sent goes through `api.js`, which tells it, so a new control needs nothing of its own.

| What is pressed | What it shows until cut0 answers |
| --- | --- |
| A button that sends something, or its key | Three small frames in the place of its words, lit one after the other, in the button's own size. Pressed again it does nothing, so nothing goes twice. |
| A switch or a choice | The new state. Pressed again meanwhile, the last choice is what is saved. |
| `Return` in a field | The same three frames at the end of the field. |
| What has something read | The same three frames, where nothing else on the page changed by the press. |

It works until what is read again because of it is there. Refused, it is as before, with why it was refused. After ten
seconds the top line says what is waited for: cut0, the folder window on this Mac, or the passkey. How far it is is never
shown there, as cut0 does not know it. What goes to an agent, and what cannot be undone, is
shown as done only once cut0 has it.

A page has its frame at once. From 200 ms on, still grey shapes stand where its pictures and lines will be
(`src/board/waiting.js`). One that could not be read says so, with `Try Again`.

Who listens to the page hears that a button works, that it is done, and why it was not. The keys stay where they were.
With Reduce motion on, the three frames stand still.

For whoever builds a page: `api.act(ops, { shown: true })` where the page shows it as done at once, `lastWins()` for what
is on or off, `readingLines()` and `notRead(line, again)` for a panel. `test/press-seen.test.mjs` presses what the page has
with the answers held back, and fails for a control that shows nothing.

## Keys

At most four commands stand bottom right, on the film two. One that has no room there keeps its key. These keys work in
every view:

| Key | What it does |
| --- | --- |
| `Q`, `E` | The page before or after |
| `J` | Go to the next thing that waits |

On a cut:

| Key | What it does |
| --- | --- |
| `Left`, `Right` | The shot before or after; while a version plays, the version before or after |
| `Down` | The versions of the part it is in |
| `Space` | Play or stop |
| `M` | The sound on or off |
| `F` | The full screen, and out of it |
| `L` | Like the shot that is there, also in a version that plays, or take the like off |
| `/` | Comment |
| `P` | The parts, where the film has them |
| `Esc` | Back from a version, put the shot down, then back to the newest cut |

On Ideas:

| Key | What it does |
| --- | --- |
| `Up`, `Down` | The part before or after |
| `Left`, `Right` | The try before or after |
| `Space` | Play or stop |
| `F` | Everything of the part at once, and back to full size |
| `C` | Say something of the one in hand |

Before there is a cut:

| Key | What it does |
| --- | --- |
| `Space` | Play the first clip, or play and stop |
| `Left`, `Right` | The clip before or after, while one plays |
| `/` | Tell your chat what to make |
| `J`, `Return` | The next thing to do |
| `Z` | Take the folder out that was just added |
| `Esc` | Back from a clip, a question or the rules |

On the parts:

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
| `L`, `A` | Open Footage, open your chats | The same |

While a question waits on what is in hand, its own keys stand there instead (see [What waits for the
owner](#what-waits-for-the-owner)). Everything a key does, a press with the pointer does too. While a field is open, `Return` sends what is typed and `Esc` closes it.

In Footage, Settings and Review `Up` and `Down` go through the groups, `Left` and `Right` through what is in the
group. `Esc` ends what is open there, then goes back to the film. Each page's own keys stand bottom
right. In Review, `Space` plays what a finding is about: the one place, then the other.

The arrow keys reach every part, version and shot; `Tab` goes through the buttons. With Reduce motion
on, nothing on the film moves: it stands at once where it goes.

## Typeface

The board sets its words in Inter 4.1 (`src/board/fonts/InterVariable.woff2`, one variable file with
weights 100 to 900 and the Inter Display optical sizes), from https://github.com/rsms/inter, under the
SIL Open Font License 1.1 (`src/board/fonts/OFL.txt`). The daemon serves the font with the page; the
system face stands in while it loads.
