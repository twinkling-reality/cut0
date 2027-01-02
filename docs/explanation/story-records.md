# Story records and precedents

Beside what was measured, cut0 keeps the story of a work: the questions put to the owner, what the
owner decided and why, the versions of each scene, and the craft behind them. Agents propose; only
the owner rules.

## Story records

Agents propose:

- **Decisions**: a question for the owner with two or more options, each with media and song
  in-points, and the shots the question is about, so that the owner hears and sees it where it is
  asked. A new decision with the same `choice` key is its next version. The one who asked can take a
  question back, while the owner has not answered it: it stops waiting, and the log keeps it.
- **Branches**: a version of a scene as ordered ranges, with its parent and why it exists.
- **Scene changes** and **threads**: a change to the film's scenes, kept as a proposal until the
  owner answers it, and a thread across scenes (see [The film as scenes](#the-film-as-scenes)).
- **Concepts** and **concept links**, with SKOS fields: an editing concept, and a link from a
  range, asset or record to it (`example`, `uses`).
- **Steps**, **actions** and **guides**: what was done, why, and how to check it worked; the log of
  what was done; how a technique is done. A step without a why and a check is refused.

`propose` takes claims and story records together, and they land together or not at all.

## Precedents

Only the owner records precedents: a pick, a no, a rule and the like, with the owner's words marked
verbatim or paraphrase, quoted by text and file (never by line number), and a status of standing,
open, superseded or reversed. A no keeps its scope: one item, a kind of item, or a standing rule.
It is never widened without the owner. Only words marked verbatim are told as theirs, in quotation marks, and only those
count as praise or as something that comes back. What an agent put into words is told as that. A pick or a no is on a decision's options, or on versions
of one scene (`branches`) the owner compared without a decision; a newer ruling on the same decision,
or on that scene's versions, supersedes the older. A ruling relayed from chat never replaces one of
the owner's own, nor a standing no: only the owner rules again, on the board. (The chat that relayed a no may put the same
words on another shot of the same cut, where they went to the wrong one, until the next cut is sent.) A ruling reaches, in
their inboxes, the lane that asked the decision and every lane that made a version among those
compared.

When a precedent quotes a note in a folder named with `--notes`, cut0 finds the quote's current
line there when it shows the precedent.

## Why a no holds

A no that an agent can walk past is advice, and advice depends on the agent reading it, weighing it
and agreeing. Models differ in all three. So cut0 holds a standing no itself, at the moment a
version is made: an export that breaks one is refused before anything is written, from cut0's own
records, whatever the agent read and whichever model it runs on. The refusal names the no by its id
and says the owner said no to this change, and nothing more of the no.

cut0 can hold a no when its records name something an export can be tested against:

- a check made from the no (the owner made it measurable, for example the shortest shot of one
  clip): the export breaks the no when that check fails on the timeline as it would be written;
- a version the no turned down (versions of a scene compared, or a decision's option that is a
  version): the export breaks the no when it plays what that version plays, at every frame of the
  sequence. Both are laid down as an export lays them down (each in-point on its media's frame, each
  length in whole frames of the sequence, inside the media), and compared frame by frame of the
  sequence: picture on the media frame shown there, and sound on the sequence frame, as picture is.
  Sound heard from a frame on is the sound from that point of the clip, and sound that starts less
  than one sequence frame apart is heard as the same; a sample or a few milliseconds is no
  difference. So a nudge that lands on the same frames, sound moved by less than a frame, a clip
  cut in two or two pieces joined, at any sequence rate cut0 knows and its media's rate or another,
  a range given as an address or as fields, or the sequence rate given another way, makes the same
  version and is refused. What the owner holds of a range is a gap, black and silent, in the
  turned-down version as in the export, as the export writes it: the same ranges under a hold are
  still that version.

What still passes: a version that differs by one real frame of picture on one edge, or whose sound
is a whole sequence frame or more apart, is another version, and is not refused; nor is a part of a
turned-down version, or the same media under another asset id. A no about a clip (keep it long,
never cut it) is held by a check made from it, not by a version.

The frame shown is cut0's model of how Final Cut Pro plays the timeline it writes: each frame of the
sequence shows the media frame at or before that time, with no frame blending or conform scaling
(the clips are written so). Final Cut Pro itself was not used to check this model.

A no given only in words, a kind of item in words, or an option's media alone names nothing an
export can be tested against. cut0 does not guess at a match from words. Such a no stays with the
agent as text, in the brief and the plan's instructions, and the owner can make it hold by adding a
check made from it. A check made from a no holds again when the owner gives that no again after
lifting it: a standing no of the owner's own on the same decision or versions turning down the same
options, of the same kind of item, or in the same words in the same scene. A relay never gives again
a no the owner lifted for good: only the owner can.

A no belongs to its project. The same clip in another project is that project's own, and a no
does not follow it there. A run works in its own project alone: its token can neither write nor read
another project's records. One table says what such a token gets from every tool, HTTP route, MCP
method and kind of address, and anything it does not list is refused. The tools that may name a
project name the run's when a call names none. A read of another project, or of a record of one (an
asset, a range, a claim, an observation, a post, an export, a decision, a precedent, a version, a
step, a guide, its checks, levels, story or views), is answered exactly as a read of one that does
not exist (404), so a run cannot learn what another work holds, not even whether the owner has a
file there. The daemon's status lists the run's project alone. Its brief shows what its role did in
this work alone: its earlier work here, the precedents pushed to it here, the records it changed
here. A role's whole history spans works, and a run's token is refused it.
What a run's token still reads beyond its project holds no other work's records: the concepts, the
vocabulary (this work's feeling words, topics and scenes alone, with the shared concepts), the
roster of roles (names and counts, with recent titles of its own work alone),
skills, the glossary and the skill, and the owner's defaults that reach its work (its identity and
bible, its outlet, and level records placed where they reach it).

Agents may see the id of a no they cannot read, and the condition and the clip of a check made from
it, which they need in order to keep to it. They never see the no's words, its reason, or the
owner's words on the check.

Only the owner goes against a standing no, by allowing it for one run or lifting it for good.
Agreeing to a plan never does, even when the plan asks for it: a plan that asks "override your
no?" is still only a plan, and a plain yes to it leaves the no standing. A record relayed from chat
only makes things stricter: it cannot reverse, supersede or override an owner's ruling or any
standing no, whoever first recorded it and whether a check or only versions it turned down hold it;
it cannot give another ruling on a decision or versions where the owner ruled or a standing no
holds, override a check made from either, or give again a no the owner lifted for good. Only the
owner's own action on the board loosens what cut0 enforces. A relayed override of an owner default
with no ruling behind it (an unlocked rule) is still accepted in one work: it only silences that
rule's warning there, since a rule alone never refuses an export.

This is held for every record a lane or a relay can write, whatever tool it comes by, as it is
written. One table names each kind and whether it can change what a standing no or a check applies
to: a precedent (a reversal, a supersede, a newer ruling), a placement (which identity and outlet a
work is in, and so which of their checks reach it) and an override. After such a write cut0 reads
the work again, and if a check or a no that held there no longer holds, the write is refused and
nothing is written. So a relay cannot move a work out from under an identity or outlet check, onto
another identity or outlet or out of one. And a relay never replaces or retires what the owner set:
an identity, an outlet, a placement, a precedent or a level record of the owner's. The owner changes
those on the board.

The plan the owner reads lists the noes it goes against, worked out by cut0 from the plan's words,
not only from what the agent chose to mention: a no named by id, a no whose subject a range named
overlaps (the clip of a check made from it, or a range of a version it turned down), and a no whose
check is about a clip named by its asset id. It lists at most 20, those named first, and says how
many more. A run that has three exports refused for standing noes, dry runs included, ends and asks
the owner.

A preview is not an export: a preview of a turned-down version can still be made, for the owner to
watch.

## The film as scenes

The story reads as the film: a tree of scenes in film order. The film is the root, and the scenes
inside it are whatever the owner calls them (sections, scenes, moments), at most four levels down;
cut0 names no level. The scenes inside a scene play one after another, in their order. See
[Story read](../reference/story.md) for the shape of the read.

At each scene, in order: a standing pick of one of its versions plays that version, in place of the
scenes inside it; else the scenes inside it play; else its cut; else nothing. A cut is what a scene
plays when nothing is picked: a span of a Final Cut project's timeline between two anchors, or a
list of ranges. A scene with a cut has no scenes inside it until the owner divides it.

A record that names a scene no live scene has makes one: an empty scene under the film, inside the
scene whose key its own key extends ("intro-the-opening" inside "intro"). A scene the owner placed
keeps its place. One only records made sits at the earliest film time its records give: a board
post they link to (as its newest version has it), or a range of the Final Cut sequence most of the
story's ranges are on. Scenes without a place follow in the order they were made. Records written
with a part before scenes existed read as scenes of the same name; a record that names a `part` is
refused with the fix to name a `scene`.

The owner changes the tree with the `scene` op: add, rename, split, divide, merge, boundary (move
the boundary between two scenes side by side), order, nest, unnest and remove. A change of
boundaries never changes what the film plays: what each scene played, its pick or its cut, is
carried into the cuts of the scenes that take its place. Each change is one event, worked out when
the owner asks for it and again as it is written, and refused when the film changed in between.
Nothing is lost: a scene a change ends keeps its records, says which scenes its material went into,
and a note on it still reaches them and shows on them. A scene that holds anything (a decision, a
version, a standing note or ruling, a thread span, a proposal waiting on it, or a lane's work) is
not removed. A scene's name is words, never one that reads as a scene's id.

Names and notes are classed apart. A scene or thread name the owner types is a label, class D: like
a number, it may reach agents. A note is class P, as footage, frames, sound and transcript text are,
and reaches agents only when the owner shares class P. Names taken from Final Cut (its projects and
event folders) are kept only when the library read keeps names, and shown only to readers of class
P; the owner may also give a scene a class P name. An agent that may not read class P cannot find a
scene by such a name: to it, the name is no scene's, and naming it gets the same answer as a name no
scene has, also when it proposes a scene added or renamed to it. Where the lists of a cut have a part
of that name, such an agent is told the part by the scene's id. The owner's accept of such a
proposal is worked out as the owner's, and refused there as a name taken.

Agents propose the same changes in `propose`, each with its reason. A proposal changes nothing until
the owner answers it with `scene_answer`. An accepted one is worked out again on the film as it is,
and refused, with what changed since, when it no longer makes the same change (a rename asked for on
a name the owner has changed since among them). Its reason waits as an option's does, in the story,
the activity log and the live stream alike. An agent's other order for a scene's scenes shows as
that scene's order choice.

Threads run across scenes: the music, a look, one person's arc, the pacing, whatever the owner or
an agent names; cut0 keeps no list of kinds. A thread has a name, a purpose and the scenes it spans,
each with one line on what the thread does there, and a span on a scene covers the scenes inside
it. Spans name scenes, not film times, so a thread moves with its scenes. The owner makes and
changes any thread with the `thread` op; a lane makes threads in `propose` and changes only the
ones its lane made.

A note is a standing precedent of kind `note`: on a scene, it reaches the scenes inside it; on a
thread, every scene the thread spans; on neither, the whole film.

A lane may be given one scene or one thread to work on, when its token is minted or when a run
starts on one; a later mint without either ends it. It reads the whole film, and the door refuses
its writes anywhere else with the fix: propose outside it to the lead. Anywhere else is another
project; a version, decision or step of a scene outside; a version answering a decision outside; a
thread span, or a scene change, that reaches a scene outside (so a lane never widens the thread it
works on); a post that names a scene outside, or carries a preview of one; a record of no project;
and a mint of a lane whose work is not inside its own. What the door cannot place is refused too.
An owner's merge of the lane's scene with another widens its work to the merged scene, and a split
narrows it again. Several lanes may work on one scene, and none holds it. The story says who works
where.

### The first cut from Final Cut

The first cut comes from a Final Cut library read already in the store. With the `film` op the
owner chooses which projects are the film's sections, and sets their order. cut0 suggests the
likely ones (the newest project of each event folder, the folders in the order the library read
gives them, never sorted by name; when names are not kept, the longest project) and applies nothing
by itself. Each section's cut is its project's timeline
from start to end, as the newest read has it, connected clips, storylines and compound clips
included, at any mix of frame rates and start timecodes.

Inside a section, cut0 suggests boundaries: at gaps, chapter markers, transitions, and song
sections and stops when song analysis is in the store, each moved to the nearest edit within half a
second and saying what it rests on. An ordinary marker never suggests a boundary by itself, as an
editor may leave hundreds; it adds to the basis of one something else suggests. The owner accepts
one with the op it carries.

Boundaries are anchored to clips, the clip on the primary storyline and how far into it, not to
times. After an edit in Final Cut, a new read moves each boundary with its clip, keeping its frame
of the material when the clip's head is trimmed, and picks, notes and boundaries stay. When a
boundary's clip was cut out, the boundary moves to the start of the next clip still there, or the
end of the project, and the scene says so. When a clip moved past another leaves boundaries out of
order, the film still plays each frame of the project once: each scene plays only what no scene
before it plays, and says so.

### Choices and options

Each scene holds its choices:

- a decision on it, with its options;
- the versions of the scene that no decision's option shows, as one choice;
- while an agent proposes another order for the scenes inside it, its order.

For the owner, each run's two versions are a choice too, listed apart from the scenes.

Each option says who made it (a lane's role and mark, or the owner when it is one range of the
owner's own timeline; an agent's re-edit of that timeline is the agent's), what it shows, how long it is, its status and its preview. A choice of 2 to
4 options that can be shown carries one grid of them, played together on one clock. Nothing is
kept for the story: it is made from the records on each read. The owner reads it on the board, and
agents read `cut0://story/<project>` with the door's rules: a ruling of class P is withheld from
them until the owner shares class P, and so are the statuses it would show and the reasons it
would show of other lanes. No record an agent reads names it. A ruling on a class P decision, or
among versions one of which is class P, is class P itself, as it carries their words and labels,
and so is one that supersedes or reverses a class P ruling, as it names it. The owner makes any
pick private by asking for class P.

The same holds for whatever is written from something private: a rule the owner makes of private
rulings, as a suggestion offers it or in his own words, or narrows from one; its check; a suggestion
that names a private record, or repeats private words an agent read while they were shared; a lift;
the reason for setting a private rule aside; a clash reported with one; the payoff of a private setup;
and an answer to a private version, note or part. It follows from what a record names, so it holds for
a log from before too, whose events stay as they were written. An agent still reads that such a check,
override or suggestion is there, and the numbers it has to keep to, without the words.

Until the owner picks, every option's reasons wait, marked "hidden until you pick": its note, its
branch's rationale, the why of the steps made for it and the maker's recommendation, so the owner
compares what each shows first. People learn more when they decide before they see the answer, so
the owner decides first by default, and is never made to: the `reveal` op shows a choice's reasons
before the pick, with the session alone, and is recorded as its own event, and a pick after it
names it (`revealed`), so the record shows that the owner looked first. Once the owner rules on a
choice (a pick, a no or a delegation), its options' reasons show; a reveal shows the options the
choice holds as the owner looks, and a version made after the look waits. A version added after a
pick among versions opens the choice again, and its own reasons wait.

The same rule holds wherever the board shows what agents said: the activity log, a lane's recent
calls, the live stream and a file's record withhold the same fields of a `propose` call and of a
step, and a run's view and its calls withhold its answer and its reasons while its two versions
wait. A call that wrote no record, such as a refused one, has its reasons withheld while any choice
in the project waits.

Agents read by the same rule. A lane always reads its own reasons; another lane's rationale, note,
recommendation and step whys read "hidden until you pick" in the story, in a record, in `find` and
in `brief`, until the owner rules on the choice or looks. Each reason goes by the lane that wrote
it: an option's note and recommendation by the decision's maker, a version's rationale by its
maker, a step's why by its writer. While they wait every option reads the same, so none shows
which one has a note or a recommendation, and `find` matches another lane's record by what it
shows, never by its reasons. Options made apart stay apart: designers shown an example before they
start copy its features, its flaws included (Jansson and Smith, "Design fixation", Design Studies
12(1), 1991).

The owner picks with the `story_pick` op, signed like any owner action. One pick compares at most
200 versions: past that, the owner picks among 200 of them with the `precedent` op, and the choice
reads picked, the versions left out of it open, until a version is made after it. A pick among
fewer leaves the choice open. The pick is a precedent: on the decision, or on the versions
compared. It is at the work level unless the owner names another, and every lane that made an
option hears of it in its inbox. A pick is not a no to the
other options: the owner gives reasons for any of them in `rejected`. A pick and a no are about what
the version played when the owner gave them
([What you said of an earlier save](../how-to/work-folders.md#what-you-said-of-an-earlier-save)).

## Pushed, not only searched

Searching alone misses precedents. So any call that names a scene and topics (`brief`, `propose`,
`board_post`, `find`) returns the standing precedents for them: on the scene, the scenes around it,
the threads through it and the whole film. A lane given a scene or a thread gets those of its work
when it names no scene.

What applies to the work in hand comes first: the owner's noes and locked rules, then those of this
scene and these topics, then those of the whole film, then those lifted from other works. One answer
lists 40. Past that it says how many it leaves out and where they all are (`standing_left_out`:
`count`, `uri`, `line`); a no or a locked rule is never left out, however many there are. `brief` for
the whole film and `cut0://precedents/<project>` list every one.

`find` takes one plain sentence, or several phrasings of one question, and searches the footage
([Asking the footage](media.md#asking-the-footage)) and the records (with the `type` of a record,
that record first), and `cut0://vocabulary` lists the owner's words, topics, scene names and concept names to write
them with.

## Levels: person, identity, outlet and work

A work (a project) sits in one identity, a brand such as a channel or a company, and one outlet,
where it is published, such as a YouTube channel.

- Precedents and checks are at the work level until the owner lifts them. Agents may propose a lift
  that cites the works where the call came up, and they hear in their inbox when the owner lifts
  or declines it.
- Rules flow down from the person to every identity, and from an identity to its outlets and works.
  Identities never share rules.
- A work that does not follow a rule gets an override with the owner's reason, and the rule is
  never edited.
- Platform facts carry their source and date. They cannot be overridden, and an export that breaks
  one is flagged.
- Conflicts are listed for the agent and the owner, never settled by cut0.
- An identity holds its arc (superseded, never overwritten) and its series. A setup on a range
  stays open until a later work pays it off. `cut0://bible/<identity>` is a read-only view.
- Skills per concept record what the owner met, was guided through, did unaided and explained.
  Only unaided in a later work counts as learned, and there are no scores.
- References sit in the owner's swipe file, an identity's look book or a work's lookbook, each use
  with its own reason, and each says whether it was made by AI.

## Places: what they liked and what they turned down

A yes or a no with a time of a cut is a place of the film: its opening, a change from one part to the next, its ending, or any other
moment. Which of these it is cut0 reads in their words, and where those do not say it, in the seconds. Praise typed under a shot is a yes,
unless it asks for something to be different.

An agent adds what it understood, as a reference of the work with `place`: what they call it, in one sentence what makes it work or why it
does not, what happens in it second by second, how it was made, and which try it came out of. It names the words it stands on, and whether
they liked it is in those words. A try that was no cut is a movie in the folder of the film. What they said of this film while they worked on
another one counts too, for a chat that hears of both. A place that was built like one they liked names that one (`like`), also where it is in another
film. So one way of telling a story stands together over all their films, and begins with the place the others were built like.

Without a cut or a movie it is what several of their words have in common. That is the agent's reading, and it is told as such. It becomes
a rule only when they say so.

### Before something is made

An agent asks `taste` with one sentence of what it is about to make (`src/like-before.mjs`). The answer has the places they liked that it can be
built like, with what makes them work and what happens in them, and what it comes near of what they turned down. Noes an agent read one
reason in stand there once, with that reason and how often it was said. Of the others the words that come back are told. How much stands
behind it is said too: "Of endings in this film cut0 has 16 they turned down, 1 they said yes to and 2 they liked." It counts what was put into cut0. A yes
that nobody passed on is not there, so it never says that they liked nothing. Places are found by where they are in the film and by their words. No
model is asked, and nothing is held up by it.

What they said without a yes or a no is in it under `also_said`. A no that says only how bad it was comes after all that say why, and a sentence written
down twice is told and counted once. Praise of another film of theirs is no yes to this one.

Where the film keeps its tries (`cut0.tries.json`), `tried` has how many were made for that place and how they took them, the last one they liked, to hold
the next one against, and every idea tried there with what they said to it. All of them, because an idea comes back in other words: "everybody in one
picture" has no word in common with "the last table". cut0 finds only words. Whoever is about to make something reads the list, says which of them it
repeats, and what is different now.

Of each place they liked or turned down cut0 keeps a small copy, a few seconds after the words are in the log (`src/places-kept.mjs`), for a film is rendered anew
and the one they spoke of goes. In that copy it measures what happens (`src/place-shape.mjs`): where the camera comes closer and how near it is at the end, where one picture
turns into another, where it is dark, where the sound comes in, grows, falls away or stops, and what of that falls together. The answer has it beside the
steps an agent wrote, by the seconds of the place. What was not clear is left out, so a place with no marks says only that nothing was seen there for sure.

The same is told without being asked for: in `brief` and on the page a chat starts with, when a version is begun or proposed, with a question on the
board, and when a film is laid. There a no whose reason is told stands no more by itself, so the rules have their room.

A place they like goes along into their other films when they say that it is for all of them, or name it in another film
([how](../how-to/keep-and-lock.md#by-saying-so)). What an agent writes of it later is told there too. Their words stay theirs.

### Taste

The page Taste, under All Films, shows the person the same over all their films (`src/place-pages.mjs`): each way of telling a story they like, with
every place of it playing, and under Turned Down each reason with the tries it was said of. What makes a place work is marked as read by an agent until they
put it in their own words. Of each place they say whether it goes along into all their films or stays in this one, and a reason becomes a rule only
there, by their press. A plain yes lets a place pass and is nothing they said they like, so it is not on the page.

## Checks, counters and suggestions

A rule the owner states that a detector can measure (integrated loudness, the shortest and longest
shot, held frames, a moment seen twice) can become a check, for the whole film or for one clip (`asset`).
One he said in a chat becomes it once he keeps it in cut0 himself, for an agent makes no check. Checks run on
every proposal of ranges and on every export, and the reply says what failed, where, and which
precedent it came from. A check made from a standing no refuses the export instead (see
[Why a no holds](#why-a-no-holds)). Only the owner makes, widens or retires a check.

Each precedent counts, from events, how often it was pushed to a lane, followed, edited and
overridden. When three or more precedents of one kind and topic agree, the board offers the owner
a rule or a check that cites them. Nothing changes until the owner writes it.

Nor does it take a topic, or an agent that proposes one. cut0 reads which way each thing he said goes
("too short" of a shot in the lake part), what is in that shot (a face, nobody, somebody who speaks, what is seen),
and what he kept, had thrown out and changed in a version of his own, or in Final Cut Pro. What comes back in three places and two cuts at the
least, and hardly ever the other way, is told to agents before they cut, with his words: how he wants it, how long those
shots were where he spoke of one at a time, and which shots of the newest cut are as he asked not to have them. That is no rule. It is never a fault, and
nothing is stopped by it. Somebody who says much of many things says some of it alike by chance, so of them it takes more
before anything is told. What an agent changed from one cut to the next is not counted as his.

A change in Final Cut Pro is read from the library, which cut0 reads again after each. It counts only in a timeline that was one
of the cuts, or a part of one, shot for shot, when it was first read: longer or shorter by more than a trim of the edge, taken out, or
put back from an earlier cut. It counts for less than a word, as a shot is also made shorter so that the next one falls right. Of a film he puts together by hand nothing is made, as there every clip is made shorter, also where a cut was made of it later. Nor is anything made
of a timeline that is another film by now, that is nearer to a later cut, or in which an agent said it worked.

When it is surer still, he is asked: "You asked five times for longer shots with a face in them: in Lake, in Car and in
Evening." It waits under Suggested with what he said, one at a time, and an agent may ask him the same in the chat. There he
says yes in his own words: the rule then stands for this film as passed on, holds his yes beside what he was asked, is
checked by nothing, and he drops it as any other. An agent cannot say it for him where cut0 hears that chat
([heard](../how-to/claude-code-sessions.md)): the words have to be among what he typed since there was something to ask, what he typed once answers one such question alone, and a "but" or a "wait, no" beside it makes it no yes. It cannot take a suggestion
that rests on something private it was not told of either, and to all his films only he puts it, in cut0. A no ends the
asking.

What he means for more than the moment he may say only once: "never use slow motion in my videos". cut0 tells such a sentence
by its words, with no model, and where they are not plain it stays a note. The agent that passed it on is told to ask him
how far it holds. For this film, it is a rule of this film in his words. For every film, it is that too, and the wider rule
waits under Suggested for his press, with his answer beside it. What nobody asked him about waits there as he said it. A
chat that starts hears how many suggestions wait and nothing of what they say, and none that rests on something private it
may not read is in the number. A remark on one shot, one clip or one part is never one of these.

A rule he goes against twice, with nothing said its way after that, is not kept in silence: agents are told what he
said since and to ask him whether it still holds, and he finds it with the rule in cut0, under Since then. cut0 changes
nothing. A rule he put to all his films counts in each of them, here too: it is not asked for again in the next one.

What holds for one part of the film is kept by the part and not by its name. Where he keeps that name to himself, the rule
as agents read it names the part by its id; on his own page it has its name.

In Settings the owner sees these as one thing, his rules: My Rules for all his work, Film Rules for
this film, and Suggested while one waits, which come into the open page as agents make them. A
suggestion shows his words it rests on, word for word, only when they are on record as his; then who
suggested it and when. He takes it for this film or for all his work, puts it in his own words, or
drops it, and a suggestion he drops is not offered again from the same words of his.

Most of what he does comes with no words: he keeps a shot, asks one back, locks a part, picks a version
over another. Agents read these acts as facts (`cut0://acts/<project>`), each with what was measured of
it and what stood beside it. cut0 counts what comes back in them, as above, and never says what his taste is: an agent
may suggest a rule that cites at least three of them, and he decides. Such a suggestion says what it
rests on in the same line ("You kept 4 shots like this, 4 to 5.9 s"; the seconds only for a rule about a
shot's length, and an agent whose number lies outside them has to say why), and the shots he acted on come first among
those he can look through. It waits only while three of its acts stand, and one he drops is not offered
again from the same acts, whatever it says. A kept shot counts while the film, as he picked it, or any
version still holds it. Acts stay in their film. Only a rule he makes for all his
work reaches another.

A rule whose words a detector can read is checked, and says how; any other is told to
agents, and stands last in its section under Not checked. A rule he takes late is measured at once on
the newest version of each part. Its row says how many shots of the film break it, the film being the
version he picked of each part, or the newest where none is picked; a closed section says it for its
rules together. The shots show as pictures under the name of their version, those of other versions
after the film's. A rule that clashes with another he has names it in its facts, and a suggestion
that would says so before he takes it; nothing settles it but his changing or dropping one. One he
drops can be taken back for as long as the page is open.

Then and now, among a rule's facts, says how many shots broke it in the first version measured after he
gave it and how many do in the newest, for the parts with three versions or more since; with fewer it
says that there are too few. `cut0://learning/<project>` gives agents the count of every version, and
what he said more than once. They are counts: cut0 draws no trend from them.

`node scripts/learning-eval.mjs --data <folder>` replays the owner's decisions in time order and
reports how often earlier precedents would have found and agreed with each one.

## Agent roles

An agent joins with the role it is given: the role named when its lane is minted (the lane's name
by default), the role a run starts with, or a Claude Code subagent's type. cut0 keeps no list of
roles. Each new role gets a mark, a shape and a colour it keeps, and a history of its work: the
records it changed and the precedents pushed to it. `brief` lists the known roles, so the same job
keeps its role, with the titles of their work in the film briefed; a chat of another film that was given
no role, and what any chat there works on, are not in it. The owner can merge two roles, and both histories stay.

## Editing concepts

50 editing concepts are seeded at start from `src/concepts.json`: definitions, what each is for,
steps in Final Cut Pro, and source links.

## Markdown views

The brief, precedents, open decisions, bible and glossary are also read-only Markdown: over MCP as
`cut0://md/...`, and as files with `cut0 md`. They are views; change things through cut0.
