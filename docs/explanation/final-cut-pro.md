# Final Cut Pro

cut0 works beside Final Cut Pro, never inside it. Edits leave cut0 as FCPXML files the owner opens
in Final Cut Pro, and cut0 learns what happened in an edit by reading copies of the library.

## FCPXML export

`export_fcpxml` writes ranges in order as an FCPXML 1.14 file. Clip starts sit on each media's own
frame grid, counted from its timecode; offsets and durations sit on the sequence grid. A range that
runs a fraction of a frame past the end of its media is trimmed to its last whole frame without a
warning. The output validates against Apple's DTD.

A range may carry a **split edit**, where its sound starts or ends at another time than its
picture: `audioStart` (where the sound starts, in seconds on the asset) and `audioDuration` (how
long it runs), the attributes FCPXML gives "to define J/L cuts (i.e., split edits) on composite A/V
clips" (FCPXML 1.14 DTD). In a **J cut** the sound starts before the picture; in an **L cut** it
runs on after it. Each edge of the sound lands on the nearest frame of the sequence. A split is
refused, with why, when the media has no sound, when the sound would run outside its media, or
when it would start before the timeline does. A field the export accepts always reaches the file.

An Agent run delivers its change the same way: a new FCPXML version that opens as a new project in
Final Cut Pro, never an edit to the open one. Checks run on every export, and an export that breaks
a platform fact is flagged.

## Library connector

The connector reads a Final Cut library without Final Cut Pro. It copies the databases of the
newest finished automatic backup, or of a library bundle you name, and reads the copy. It never
opens or scripts Final Cut Pro and never writes under `~/Movies`.

A read writes a run, an asset for each media file and each project (a sequence), and observations
on the range each item covers:

- placements with their source ranges;
- split edits: a clip's sound with in and out points apart from its picture, as in a J or an L cut;
- effects with their parameters;
- titles, never their text;
- volume, fades, transitions and markers.

The changes since the last read become **observed steps**, each with its C2PA action and no made-up
why. Names and marker text are read only when the owner turns on `share.private`, and are class P.

Each media file the library links to gets cut0's content id, so the library's asset is joined to
the asset ingested from the same bytes. That asset then knows each range of it the film uses and
where it sits (`fcp.use`). The paths are read only to find the files and never leave the reading
process.

A read of an unchanged library writes nothing. With a watch, each new finished backup is read again
as a background job, so the steps show up as the film is worked on. See
[Read a Final Cut library](../how-to/final-cut-library.md).

## Show me how

For each change, cut0 writes the steps to make it by hand in Final Cut Pro: an Agent run's new
version, compared with the version before it, and the changes between two reads of a library. Both
come from the same diff: FCPXML versions are read into the library reader's project model, and
their items are matched by media, source range, template and place, since FCPXML has no stable
item ids: an item in the same storyline and lane first, then the one with the most source in
common, then the one that looks the same (enabled, roles, audio or video only, name), then the one
between the same neighbours, then the nearest in storyline order, counted from both ends. Clips
alike in place and source pair by how they look because a step names a clip by what the owner sees
of it; where pairing them by their neighbours first gives a guide of fewer steps (a pitfall counts
as one), that guide is the one given. A clip that comes to play only its audio or only its video,
or both again, is a pitfall, since cut0 does not give the steps for it. An item left over in another's place
(of the same kind and lane, on the same frame of the same parent, of the new parent that replaces
that parent, or of the gap Edit > Replace with Gap leaves of it, on its start and of its length,
which keeps the clip's connected clips) replaces it, so a connected storyline whose clips all
change is still that storyline, with each clip replaced in it. Under any other parent, a gap that
has moved or changed length included, or when its parent went, the old item is deleted and the new
one added, as Final Cut Pro does: deleting a whole clip deletes the clips and storylines connected
to it ([Remove clips from projects](https://support.apple.com/guide/final-cut-pro/remove-clips-from-projects-verc5d34129/mac), in Apple's guide).

Several changes that are one edit in Final Cut Pro become that edit: a clip in two pieces with the
same media is a blade, a section taken out between two pieces is two blades and a ripple delete
(a jump cut), neighbours trimmed by the same frames are a roll or a slide. A piece cut from a clip
starts with the clip's effects, sound and keyframes, so only what differs from them is a step. Each
step names the command as Final Cut Pro does, with its menu path, shortcut or inspector control, the
value to set and the timecode, and each group of steps cites the page of Apple's Final Cut Pro User
Guide it comes from.

Each step is an action (what it does, the item it works on, the time, the lane and the values) with
its text made from it, and cut0 makes the steps on a working copy of the old version: every step
is done on the copy as it is written, so each time and each "the clip at" is where things are when
that step runs, not where they were before the steps or will be after them. A clip is named by its
media and time, with its lane too when another item of the same media starts with it, and with its
length, or else where it opens in its source, or else what the owner sees of it (disabled, audio or
video only, a standard role), when that other is in the same lane. A clip's name and a role of the
owner's own never tell it apart, nor do its own settings (volume, effects, a transform, sub-roles):
where only those do, the step says how many are alike there and a pitfall says to pick the one by
them in the inspector, as the new version has it.
Clips alike in all of these are named alike, since either one gives the same timeline. Connected
clips and markers are anchored in their item's own time, as FCPXML has them, so a trim of a clip's
start leaves them on the same frame of it. A blade or a jump cut of a retimed clip works out the
pieces' source through the clip's time map, so a moment taken out is as long in the timeline as in
the clip. The steps come in turns: transitions and connected clips the new version does without; clips that
change places in their storyline, one drag each; then each storyline from its start to its end
(blades and jump cuts, Replace with Gap, Lift from Storyline, replacements, speed, trims, rolls,
slides, slips and new items); then connected clips (those that come, those replaced in their
place, and those that move to another clip or lane); then the items the new version does without;
transitions; markers; and last, the settings of each item. Each time is on a frame at the
project's rate, from its start timecode; a clip's source timecodes are at its media's own rate and
timecode format. Whatever the steps leave unlike the new version is a pitfall that says what to
check, never left for the owner to find: a storyline left out of order lists its items in the new
version's order from the first one out of place.

cut0 checks each guide before it gives it: the steps, done on its working copy, must give the new
version. Where they do not, the guide is still given, and each place they leave unlike the new
version is a pitfall (the first 10 one by one, then how many more), so the owner compares those by
eye. In Final Cut Pro, each step's check says what the timeline shows once it is done. When a check
does not hold, the steps after it may name a time or a clip that is not there: undo that step
(Edit > Undo) and do it again as written. A check that still does not hold means Final Cut Pro did
something its guide does not say; the guide does not change with it, so from there the owner
compares the timeline with the new version by eye.

Only edits whose result Apple's guide gives are used. With skimming on, an edit made with its
keyboard shortcut happens at the skimmer rather than the playhead, so steps that move the playhead
open by turning skimming off. A marker is added to the clip the step selects first, since
the guide does not say which clip gets it when several are under the playhead. A connected clip the
new version plays in the primary storyline is dragged to its edit point there, which the guide
says is in effect an insert, then trimmed to its length. A clip deleted from a storyline takes the
clips connected to it with it, so a connected clip the new version keeps is first dragged to the
clip it stays on, then the clip is deleted. A moment taken out of a clip is two blades and a
Delete of the piece between, so the same goes for the clips connected to that piece. The steps
never delete part of a clip, after which Final Cut Pro moves its connected clips to the nearest
clip of the primary storyline, to a place the guide does not give. Edit > Lift from Storyline leaves a gap in the clip's
place, so it is the step only when the new version has that gap; a clip taken out of its storyline
with no gap left is dragged out, and the storyline closes up. A title in a storyline is dragged from
the Titles and Generators sidebar to its edit point; one above it is connected. A source range to
add or to replace with is marked by its first and last frame, since the guide does not say whether
the end of a range takes in the frame under the playhead, and Replace gives a clip the length of
the range, before any change of speed. A range of a medium at another rate comes to a whole number
of the project's frames, and when that is not the new version's length, the clip's end is trimmed
to it. A trim moves an edge by whole frames of the project too: from a medium at another rate, a
trim whose nearest whole number of frames lands half a frame of the source or more from the new
version's in-point is a pitfall, and it gives the length and end the clip must have, with the source
range Replace lands it on exactly. One that lands nearer is a step, whose check names the frame of
the source the clip starts in after that trim. The steps after it count from the whole frames that
step takes off: the length it leaves, and where the connected clips that ride on the clip go, as
they move with its content by as many frames; and they name the clip by where it opens. No step
names a time before the timeline's start: a connected clip a trim would take there is moved later
first, so the trim leaves it in its place.

Final Cut Pro moves a connected clip dropped over another in one lane to a lane its guide does not
name, so the steps clear a stretch of a lane before they fill it. What holds the place goes first
when the new version does without it, or goes to its own place first, or waits in a lane neither
version uses while the other moves in; two clips that trade places pass that way, and a clip whose
place a storyline holds until its old clips are deleted goes there after the deletes; one whose clip
is deleted with it first is a pitfall. A step in a storyline that moves what comes after it is tried
on a copy first, so the clips it carries along clear the way the same way. The work for one guide
has a limit, and past it the guide gives no steps and says so.

A project may still hold connected clips that share time in one lane: Final Cut Pro keeps them so,
and draws them in rows of its own, which Edit > Move > Move Up and Move Down swap
([Arrange clips in the timeline](https://support.apple.com/guide/final-cut-pro/arrange-clips-in-the-timeline-verc147f195/mac)).
Two items share time when they do for at least one frame of the project; less than that is a touch.
A pair that shares time in either version is left as it is. A step that puts an item over another in
its lane, or works on one of such a pair, is still given, and its check names the two and says to
look at where Final Cut Pro puts them: each time a step makes the pair, and once for steps that
work on it while it stays so. An item a step leaves over three others or more is named once, with
how many items it shares time with in its lane and from when to when. Past what one check holds,
the list goes on in at most three steps of their own that only look, the last of which counts the
pairs left and says in which lanes and between which times they are. A stored guide that leaves out
steps past what a subgoal holds says how many, and when those that name items sharing time are, in
its first pitfall. A guide whose steps name a lane says, beside why it is worth
following, that a lane is the number Final Cut Pro keeps for where a connected clip sits: lane 1 and
up are above the primary storyline, lane -1 and down below it. Apple does not say that a lane number
is a row on screen, so cut0 counts lane 1 as the first row above the primary storyline and lane -1
as the first row below it, and the guide says to check where each clip is.

Edit > Connect to Primary Storyline puts a new clip in lane 1, so a new clip is connected where lane
1 is free (or, with none free, where what holds lane 1 at its time waits in a free lane) and then
dragged to its time and lane. A new title or generator comes in at a length the guide does not give,
so it is connected where lane 1 is empty from there to the end, and
Modify > Change Duration ([Extend or shorten clips](https://support.apple.com/guide/final-cut-pro/extend-or-shorten-clips-ver9847ec25/mac))
gives it its length straight after. A template that takes another title's place is dropped on it
with Replace from Start, which keeps the length of the clip it replaces
([Replace clips](https://support.apple.com/guide/final-cut-pro/replace-clips-ver4e2fcf0/mac)), before
Change Duration gives the new length. A connected storyline the new version does without gives up
the clips it keeps before it goes: each is dragged out, or, when all of them stay as connected clips,
the storyline is broken apart with Clip > Break Apart Clip Items
([Add storylines](https://support.apple.com/guide/final-cut-pro/add-storylines-ver8e3f1748/mac)). What
none of this can make is a pitfall that says where the new version has the item: its start, length,
source, what it is connected to and in which lane.

Three things the steps rest on are not in Apple's guide. cut0 assumes them, and the step that
depends on each says what the owner should see, so a difference shows at once:

- Where Clip > Break Apart Clip Items puts a storyline's clips. The guide names the command but not
  where the clips go. cut0 takes it that each stays where it plays, in the storyline's lane,
  connected to the primary clip under its first frame. The step's check names each clip's start,
  lane and the clip it connects to.
- That a connected clip dragged to a time in a lane where nothing is stays there, connected to the
  primary clip under it, and the same for a clip dragged out of a storyline. No page says so. Each
  such drag's check names the clip's start, lane and the clip it connects to.
- How long a new title or generator comes in. No page gives a default length, so cut0 does not count
  on one: lane 1 is empty after where it comes in, Change Duration sets its length at once, and that
  step's check gives the length.

Where the guide is silent on what an edit does (whether a delete takes the transitions on a
clip's edges, which clip a moved connected clip connects to), cut0 follows one set of rules, which
its tests check the steps against: done on the old version, the steps of random edits at mixed
frame rates must give the new version.

What the guide does not cover is said in the step that needs it, for example which Frame Sampling
choice an FCPXML value is. A change cut0 cannot turn into steps, such as an adjustment with no known
inspector control, a trim of a retimed clip or a caption, is listed as a pitfall of the guide, never
guessed. So is a change to a part cut0 does not read: multicam angles, the audio channels and roles
of a clip's parts, a clip's sub-roles, the text style of a title and what is inside a compound or
multicam clip are
compared by a keyed digest that never leaves the process, one that does not change when Final Cut
Pro numbers its resources again. A setting whose value is not a number where Final Cut Pro shows a
number is a pitfall too, and so is a version of more than 5000 items, or more than 100 clips
changing places in one storyline: steps past those are more than anyone would follow. The name of a
template or effect of the owner's own is never shown.

The steps are stored as a guide of the project, written by cut0 and linked to the versions it goes
between. A step links to a technique (a concept) only when the edit is that technique by its
definition, such as a speed change below 100% and slow motion. A subgoal whose techniques the
owner has learned, as the owner's skills show them (done unaided in a later work than the one where
the technique was first met), shows as a hint wherever it falls in the guide, until the owner gets
stuck on it there, since full help on a skill the owner has slows them down. Every other subgoal
fades from the last one first, as in every guide. Media are named by their cut0 asset id,
never by path, file or project name.

cut0 does not read a project's start timecode or drop frame setting, or a medium's timecode
format, from a library, so the times of a library read's guide count from 00:00:00:00, non-drop
frame, with source timecodes at each medium's own rate, and the guide says so beside why it is
worth following. A speed change from a library read, and the keyframes of a setting past the first
12, are pitfalls too. FCPXML gives volume keyframes in dB; a library gives the gain it stores, and the steps say so.
