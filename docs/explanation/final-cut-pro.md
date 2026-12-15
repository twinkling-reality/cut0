# Final Cut Pro

cut0 works beside Final Cut Pro, never inside it. Edits leave cut0 as FCPXML files the owner opens
in Final Cut Pro, and cut0 learns what happened in an edit by reading copies of the library.

## FCPXML export

`export_fcpxml` writes ranges in order as an FCPXML 1.14 file. Clip starts sit on each media's own
frame grid, counted from its timecode; offsets and durations sit on the sequence grid. A range that
runs a fraction of a frame past the end of its media is trimmed to its last whole frame without a
warning. The output validates against Apple's DTD.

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
item ids: an item in the same storyline and lane first, then the one between the same neighbours,
then the nearest in storyline order, counted from both ends.

Several changes that are one edit in Final Cut Pro become that edit: a clip in two pieces with the
same media is a blade, a section taken out between two pieces is two blades and a ripple delete
(a jump cut), neighbours trimmed by the same frames are a roll or a slide. A piece cut from a clip
starts with the clip's effects, sound and keyframes, so only what differs from them is a step. Each
step names the command as Final Cut Pro does, with its menu path, shortcut or inspector control, the
value to set and the timecode, and each group of steps cites the page of Apple's Final Cut Pro User
Guide it comes from. Clips that change places in their storyline are dragged first, one drag each,
at the times of the old version. The other steps run from the start of the timeline to its end, at
the times of the new version, and what goes away comes before what comes in at the same time. Each
time is on a frame at the project's rate, from its start timecode; a clip's source timecodes are at
its media's own rate and timecode format.

Some steps follow from what Final Cut Pro does to connected clips. A clip deleted from a storyline
takes the clips connected to it with it, so when the new version keeps one, the clip is deleted with
the Grave Accent key held, which leaves them where they are. Edit > Lift from Storyline leaves a gap
in the clip's place, so it is the step only when the new version has that gap; a clip taken out of
its storyline with no gap left is dragged out, and the storyline closes up. A source range to add or
to replace with is marked by its first and last frame, since the guide does not say whether the end
of a range takes in the frame under the playhead, and Replace gives a clip the length of the range,
before any change of speed.

What the guide does not cover is said in the step that needs it, for example which Frame Sampling
choice an FCPXML value is. A change cut0 cannot turn into steps, such as an adjustment with no known
inspector control, a trim of a retimed clip or a caption, is listed as a pitfall of the guide, never
guessed. So is a change to a part cut0 does not read: multicam angles, the audio channels and roles
of a clip's parts, the text style of a title and what is inside a compound or multicam clip are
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
