# Final Cut Pro

cut0 works beside Final Cut Pro, never inside it. Edits leave cut0 as FCPXML files the owner opens
in Final Cut Pro, and cut0 learns what happened in an edit by reading copies of the library.

## FCPXML export

`export_fcpxml` writes ranges in order as an FCPXML 1.14 file. Clip starts sit on each media's own
frame grid, counted from its timecode; offsets and durations sit on the sequence grid. A range that
runs a fraction of a frame past the end of its media starts up to a frame earlier, or where it cannot,
is trimmed to its last whole frame without a warning. The output validates against Apple's DTD.

The sequence has the rate that is asked for (`rate`). With none it is the version's own: the `fps` of its
file, or the rate of the Final Cut project it is tied to. A version that gives none takes the film's: the
rate of the newest Final Cut project read, else the one most of the film's version files count in. Only
where the film has none is it the rate most of the clips have. Clips of other rates play beside each other
in it at their own speed.

Every cut lands on the frame of the sequence nearest to where the lengths before it add up to, whatever
the clips were filmed at, so a version of whole frames keeps each of them, and the file, the version and
its preview are as long as each other. A preview is made at the same rate, above 30 frames a second at
half of it.

A file belongs to the version it is of. An agent names the version, or cut0 finds the one with the same
ranges, and that version shows the file on the board, under "Export": a press downloads it. A person
without an editor gets a movie instead ([Make the film file](../how-to/film-file.md)).

A range may carry a **split edit**, where its sound starts or ends at another time than its
picture: `audioStart` (where the sound starts, in seconds on the asset) and `audioDuration` (how
long it runs), the attributes FCPXML gives "to define J/L cuts (i.e., split edits) on composite A/V
clips" (FCPXML 1.14 DTD). In a **J cut** the sound starts before the picture; in an **L cut** it
runs on after it. Each edge of the sound lands on the nearest frame of the sequence, counted from the
picture as it was asked for. A split is
refused, with why, when the media has no sound, when the sound would run outside its media, or
when it would start before the timeline does. A field the export accepts always reaches the file.

### How a clip sits in the frame

A clip of a `cut_list` may say how its picture sits in the frame, with three fields, each optional:

| Field | What it says | Written as |
| --- | --- | --- |
| `framing` | `"fit"` (all of the picture, with bars), `"fill"` (the frame is full, what stands over is cut off) or `"none"` (its own size) | `adjust-conform` |
| `transform` | `scale`, a factor, 1 as it is; `position`, `[right, up]` in percent of the frame's height | `adjust-transform` |
| `crop` | `left`, `right`, `top`, `bottom`: cut off each edge, in percent of the picture's own height, the rest staying where it is | `adjust-crop`, trimmed |

An upright clip that fills a wide frame, showing a little below its middle:
`{"asset": "a0123456789abcdef", "in": 0, "out": 4, "framing": "fill", "transform": {"position": [0, 25]}}`.

The answer reads the file back and says for each such clip what came out of it: "fill, moved 25
percent up. It shows all of its width and 42.1 to 73.7 percent of its height, from the top, and it
covers the whole frame." A dry run says the same and writes nothing. `not_carried` names what the
file does not hold or Final Cut Pro does not take, clip by clip, with what was asked and what the
file holds:

- any framing, when no one size is the commonest among the clips: the list then does not say what
  frame the film has;
- a `crop` of a clip stored turned, as phones store them, or of a still: the format does not say
  whether the edges are counted before or after it is turned;
- a volume over +12 dB, where Final Cut Pro's control ends. The file holds what was asked.

This follows the format's own description, and cut0's tests read it back from the file. No such file
has been opened in Final Cut Pro yet, so how the program frames it is not known until somebody
looks. A preview in cut0 shows every clip fitted in the frame, whatever its framing.

### Export over the owner's timeline

Without more, an export holds the ranges alone, and its answer says in one line that titles and
effects are not in it. To keep them, the owner gives cut0 the timeline itself as a **base**: an
FCPXML file of the project, exported from Final Cut Pro, dropped on the board or saved in a folder
named once on the board, which cut0 looks in and never writes to. FCPXML 1.10 to 1.15 in UTF-8 is
carried; another version or encoding is refused with how to export again.

What cut0 knows of these files comes from Apple's FCPXML DTDs and from files it wrote and read back.
Its tests check every file against the DTD and read it back; they never import a file into Final
Cut Pro, so nothing here states how Final Cut Pro takes one. The owner opening the file is the
check of that.

A folder is refused when it is, is inside or holds ~/Movies, cut0's data folder or its key folder.
Folders are compared by what they are on the disk (device and inode, of the folder and of each folder
above it), not by how a path spells them, so neither a change of letter case, a link nor another
name the disk gives the same folder gets past it; this is checked when the folder is named and at
every look. In the folder, cut0 follows no link: a file or bundle that is a link is skipped, a file
with another name too (a hard link) is not taken, each file is opened without following links and
checked to be the one listed, and a folder later replaced by a link or by another folder is no
longer read. A file that cannot be read is counted and the others go on; one refused because cut0
was busy is taken at a later look.

cut0 matches the file to the timeline it read from the library, by the project's own id, else by
the date it was saved, its length and its frame rate together, never by name alone. When more than
one timeline matches by those, the answer says so and cut0 does not pick one. When a newer library
read shows the timeline changed after the file was saved, every answer about that base says: "the
timeline changed since this file was exported: export it again to keep titles and effects exact".

`export_fcpxml` with `base` alone lists the base: its items by kind, lane, place and length, with
cut0's asset ids, and the base's `base_version`. `export_fcpxml` with `base` and a change writes the
owner's file again with only the change in it. Elements the change does not touch are copied byte
for byte, comments among them, so effects with their parameters, titles, captions, roles, keywords,
markers, metadata and anything cut0 does not model come out as they went in; an attribute the file
leaves out, such as a start of 0s, stays left out; a comment before an element the change removes
stays; and a base exported with no change is the same file. The change is either:

- **a version** (`ranges`): cut0 works out the edits that make the primary storyline play those
  ranges in order. Each clip is paired with the range it shares the most of its own footage with,
  over all the clips of a file together, so a clip keeps its footage, effects and markers; a clip
  paired with part of a range is trimmed to it; a clip two ranges are cut from is bladed; a clip out
  of order is moved; a clip no range shares footage with is deleted; a range no clip shares footage
  with comes in as an inserted clip. Gaps, titles, generators, compound, multicam and sync clips,
  auditions, retimed clips and rate-scaled clips stay where they are, and the answer lists them as
  carried. A time within a microsecond of a base clip's own range, or of a frame of its media or of
  the project, is that time, so the listing's times given back, exact or as decimals of six places,
  are the timeline as it is: no edit, whether a mixed-rate clip starts on its media's frames, on the
  project's frames, or whole project frames from its base start. A range's split edit is written on
  the project's frames, as an insert's is.
- **edits** (`edits`) of the base's items, by the ids of the listing, with `base_version` from the
  same listing: a trim (`start`, `duration`, `audioStart`, `audioDuration`), a delete, a blade, an
  insert of a range, or a move within the primary storyline. When the project's newest base is no
  longer the one listed, the edits are refused (409) with "list the timeline again".

What each edit does: a delete closes up what comes after it, and what the item held (connected
clips, markers, transitions on its edges) goes with it, which the answer says; a blade gives each
piece the clip's effects, its own copies of anything with an id, and each connected clip and marker
stays with the piece its frame is in. A trim keeps markers and connected clips on the frames they
were on; when it makes a clip play footage it did not play before and the clip has effects or
adjustments, the answer says so for that clip, since they cover that footage too. A move to
where a clip already is changes nothing. Anything that cannot be written exactly is refused with
the reason and the plain export offered: a cut between two frames of the project and of the media, a
trim that cuts off the frame a connected item hangs on or would hang a connected item before its
parent's first frame, a trim that names no change, a trim that leaves a transition less media
than it plays, a clip shorter than the transition on its edge, a speed change or scaled rate
conform, a blade of an audition or of a connected clip, or a split edit the change would have to
guess. Before any file is written, cut0 checks it: every id given once, every reference resolving,
every time a whole or fractional count of seconds that is not negative, and the primary storyline on
the project's frames when the base was. A file that fails is not written and the call is
refused.

Mixed frame rates and rate conform follow the FCPXML DTD's timing rules. Every item's `offset` and
`duration`, and every connected item's place in sequence time, sit on the sequence's frame grid. For
a clip whose media rate differs from the sequence rate without speed scaling (`<conform-rate>` with
`scaleEnabled="0"`, or no `<conform-rate>` element, so one second in the sequence plays one second
of source media through frame sampling), an inserted clip opens on its media's frame grid and writes
`<conform-rate scaleEnabled="0" srcFrameRate="..."/>`, while a blade or start trim over a base may
place `start` on the media's frames, on the project's frames, or whole project frames from the
clip's base `start`. Shifting a mixed-rate clip's `start` by whole project frames keeps every
connected item (titles, sound, connected clips and connected storylines) on the project's edit
frames and anchored to the same content frame; a shift that would move any connected item between
two project frames is refused. When `<conform-rate>` enables speed scaling (`scaleEnabled="1"`, or
`scaleEnabled` omitted because the DTD defaults it to `"1"`, with a source rate different from the
sequence rate, using `srcFrameRate` when given or the clip's format rate otherwise), cut0 treats the
clip like a retimed clip: it is listed with `rateScaled: true`, carried byte for byte by versions,
allowed to move or delete, and refused on trim or blade. A `<conform-rate>` whose source rate
matches the sequence rate does not scale playback and stays editable.

### Held media

In the plain export, what the owner holds of a range is a gap, black and silent, as a preview of it
plays it; a split edit is refused where its picture or sound would take in held media. Over a base,
a hold on parts of a file blocks no export. A file the owner holds wholly is never added or changed
by an agent: not as a range, not as an insert, and not as an item of a base. A base that plays it
is still taken, and each item that plays it is a **kept item**: carried as the owner's own text,
with all it holds and all connected to it, only its place moving with the edits around it; listed
by id, kind, lane, place and length only (never its file, name or source range); and left out of
the version. An edit of a kept item, or of anything inside it or connected to it, is refused with
the same text. A file cut0 cannot resolve to one of its own, such as a copy at a path it does not
know, is treated the same way and with the same answers; a path in a folder that holds none of the
project's files is never looked at on the disk. Holds are read through the same lookup every gate
uses, at each call, and again once the work is done: when one changed in between, the work is done
again once with the holds as they are, and a second change is refused (409).

Over a base, the owner's checks see the timeline as written. Its length and its shots count all it
plays: kept items, titles, gaps, compound, sync and multicam clips. Checks that need content read
the clips of the primary storyline cut0 has the files of; what they cannot read (compound, sync and
multicam clips, titles, connected items, kept items) is listed in the answer as not measured, with a
count of each kind, and a preview of the export says what it plays black and silent.

### What one call carries

The work on a base runs on a thread of its own, so the daemon goes on answering: at most 30
seconds of running and 512 MB of heap a call, two at a time, eight more waiting at most 60 seconds
each; past any of these a call is refused with 503. One call over a base carries at most 2,000
edits or 2,000 ranges; the edits cut0 works out for a version are not counted against it, and the
plain export has no such cap. A base is at most 32 MB, 20,000 items and 150,000 elements. A job's
memory grows with the file's elements more than with its bytes: at 150,000 elements the heaviest
job, a version of 2,000 ranges, needed 416 to 448 MB of heap, and with two such jobs running the
daemon reached 1.2 to 1.5 GB in all. A project
keeps its 20 newest bases, and its two newest of each timeline. A look at a watched folder takes at
most 8 new or changed files; the rest are taken at the next look.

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
- compound, multicam and synchronized clips: referenced sequences and inline compound clips are
  recorded as reference sequences (`is_reference: true`) with their inner placements, origin time
  and multicam angles (with active video and audio angle identifiers on the outer placement),
  expanded up to depth 8 with cycle detection when planning previews, stills and scene ranges;
  reference sequences are excluded from project listings, and top-level project timelines keep
  their outer items intact;
- effects with their parameters;
- titles, never their text;
- volume, fades, transitions and markers.

When a compound, multicam or synchronized clip has no recorded inner items, forms a cycle or sits
beyond the depth limit of 8, it stays unexpanded (`not opened` for stills, black and silent in
previews).

The changes since the last read become **observed steps**, each with its C2PA action and no made-up
why. Names, marker text, and owner-chosen Motion template or custom effect names are read only when
the owner turns on `share.private`, and are class P; custom template and effect parameter names are
redacted from class D observations even when `share.private` is on. Built-in Apple and Final Cut
Pro effect and template names remain class D so step classification and guides stay accurate.

Each media file the library links to gets cut0's content id, so the library's asset is joined to
the asset ingested from the same bytes. That asset then knows each range of it the film uses and
where it sits (`fcp.use`). Media files are resolved only as regular files inside the copied or
named library bundle; symbolic links inside the bundle are never followed, and
`__BackupInfo.plist`'s `originalURL` is never followed to arbitrary paths on the Mac. Paths are
read only to find the files and never leave the reading process.

Library copies, SQLite reads, property lists, NSKeyedArchiver blobs and read-child processes are
bounded in bytes, file count, object count, memory and time, with views, triggers, virtual tables,
sparse files and symbolic links refused and failed copies removed on exit. See
[Parser and import limits](../reference/limits.md).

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
of it; where look broke a tie and pairing them by their neighbours first gives a guide with fewer
working-copy differences against the new version, or equally few working-copy differences and fewer
steps (a pitfall counts as one), that guide is the one given. The second pairing reuses the
already-parsed models without parsing the FCPXML again and is skipped when look broke no tie. A clip that comes to play only its audio or only its video,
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
