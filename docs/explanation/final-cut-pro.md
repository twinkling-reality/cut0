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
