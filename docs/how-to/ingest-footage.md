# Ingest footage

A folder of footage is added by the owner from the board, or by the lead from the command line.
Both start the same ingest: one scan of the folder, then the same background jobs with the same
settings. No lane's token can ingest. What the owner adds is kept as added by the owner, and what
the lead adds as added by the lead.

## Add a folder from the board

With no film yet, or a film with no footage, press `J` (Add Footage) on the film and choose the folder in
the Mac's own window. Choosing it adds it. The first folder makes the film, which takes the folder's
name; change it in Settings, under General. The pictures arrive by themselves as the clips are read in. A
folder cut0 cannot use stands there by its name with why, and `J` chooses another. If it was the wrong
one, `Z` takes it out again, as long as you have done nothing else.

To add another folder to the film that is open: in Settings, under Folders, choose "Add
footage" and press Return (or press A from any folder), and choose the folder. Its row then says how far
it is.

A window lost behind others comes back when you press the same key again. Where no window can open (no
Mac, nobody signed in at its screen, cut0 started with `CUT0_CHOOSER=0`) a field takes the folder's full
path instead.

The screen sends the `ingest` action, confirmed like every owner action (with the passkey once one
is enrolled):

```json
{"op": "ingest", "project": "demo", "folder": "/path/to/footage", "title": "Demo"}
```

- `folder` is the absolute path of a folder on this Mac that cut0 can open. A whole disk, the
  home folder (or a folder that holds it) and a folder cut0 keeps its own files in are refused,
  each with what to give instead, whatever the path is typed as: folders are compared by what they are
  (the device and file number of the folder and of each one above it), not by how a path spells them.
  No refusal names a path.
- The folder you choose is the one that is read in. If a link has put another folder in its place by
  the time the action is finished, or by the time the scan starts, it is refused and nothing of it is read.
- `title` names the project when this folder is its first; without it the project is named by its
  id. For a project that exists it is left out; `project_title` changes a title.
- A folder the project has already is refused, and nothing is started twice. A folder whose last
  scan left something out (it failed, found nothing, or could not read a file or a folder inside) is
  looked at again when it is added again, as is one that files were put into since, and a clip that is in already is not read a second time.

The answer comes at once, with `ingest: {project, created, job, progress, line}`; the work goes on
in the background. The log holds the owner's own event first, with the folder and the name of the
project it makes; the project and folder events cut0 writes after it name that event
(`owner_event`), and the project and the folder are kept as made by the owner.

Folders marked as reference material, folders to skip and derived folders are options of the
command line only.

## Take a folder out again

In Settings, under Folders, choose the folder and press **Take Out of Film** beside its facts, or `Z`.
It says how many clips leave the film and how many stay, and Take Out of Film or Return takes the folder out. Only you can; no agent can.

- The files stay where they are, and cut0 deletes nothing of its own either: its log gets one event more.
- The folder's clips are in no answer from then on: not on the Footage page or in a search, and not in what
  an agent reads. An agent that had a clip's id from before is told that it is not in the film any
  more. What was running for them stops.
- A clip that another folder of the film holds too stays. So does one a version uses, until that version is
  dropped or replaced by a newer one; a shot you kept, and one you asked back, hold their clip as well.
- Where the film has the same clip as another file in another folder, that file stands in for it: in the
  counts, and in a version that was dropped. A version that stands keeps the file it was cut from.
- A Final Cut library that is connected stays connected, but has no say in this: what it calls a clip that is
  out is out too, and reading it again brings nothing back. A clip comes back by itself when a timeline
  uses it. One the library brought in before its folder was added stays.
- A name you gave somebody stays with them in the clips that are left. Who is only seen in clips that are
  out is not listed until the folder is back.
- The same folder added again has everything back: the clips, what was found in them, their labels and your
  notes. Nothing is analysed twice; what had not finished goes on.
- A film on another project that has the same clips keeps them.

The screen sends `{"op": "take_out", "project": "demo", "folder": "/path/to/footage"}`, after
`POST /api/owner/leaving` has said what would leave.

## When something is in the wrong film

Tell your agent what looks wrong. It reads [`cut0 films`](../reference/cli.md#films) and puts what would set it right on one page:
a folder moved to the film it belongs to or taken out, a film renamed, a film off the list or back on it. Each change has a
switch and says what it does. **Make Changes** does those that are on, and nothing changes before. A folder that moves takes along what cut0
found in it, so nothing is analysed twice. Your labels and notes stay in the film they were made in.

**Undo** puts all of it back. It is on the page after the press, and for a day under Films Changed in the panel
of the button at the top right.

## Add a folder from the command line

The command takes the lead's token from the data folder's `lead.token` by itself, when
`CUT0_LANE_TOKEN` is not set.

```sh
node bin/cut0.mjs ingest --project demo --folder /path/to/footage --title "Demo"
```

The command looks through the folder first: one with no video, still or sound file in it, or one that
cannot be opened, is refused and nothing is made. It then waits for the scan and says how many files
the project holds. A scan that takes over a minute goes on by itself.

Run it yourself, in Terminal. When an agent runs it, with no terminal and no key of its own, cut0 asks you
on a page first and reads nothing in before your yes.

Each media file in the folder becomes an asset of the project. Ingest runs as background jobs:
first a proxy for every file a browser cannot play as it is, then the analysis. See
[Media analysis](../explanation/media.md) for what each job does.

- `--reference` marks the folder as reference material, not the project's own footage.
- `--skip exports,old` leaves out folders and files by name or by path inside the folder. `./exports` is only
  the one right in the folder, and in the name of a file `#` is any number: `frame_#.png` leaves out a whole
  numbered run.
- `--derived` also ingests folders of derived files: frames, thumbnails, and editors' render and
  proxy folders. They are left out by default.

cut0 will not ingest a folder that holds its data folder or its key folder.

## Correct when clips were filmed

A clip that was downloaded, sent or converted may say no time any more, and some cameras write another time zone.
Put an XMP file beside it with the right one, as photo programs do. It is named after the clip, `clip.mov.xmp` or
`clip.xmp`, and the clip itself is not changed:

```xml
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/"
    exif:DateTimeOriginal="2026-03-14T09:30:00+01:00"/>
</rdf:RDF></x:xmpmeta>
```

cut0 reads `exif:DateTimeOriginal`, else `photoshop:DateCreated`, else `xmp:CreateDate`, and takes it before what the
clip says. Write the time as it was where the clip was filmed, with that place's distance from UTC, so that the clip
stands on the right day. The dates are read as the clips come in, so put the files there before you add the folder. For
clips that are in already, the lead reads the details again: `cut0 call ingest '{"project": "demo", "layer": "meta"}'`.

## Follow progress

```sh
node bin/cut0.mjs status --project demo
```

`status` reads `cut0://project/demo`: the assets, ingest progress and exports.

On the board, `/api/board/folders?project=demo` gives each added folder its own `ingest`: where
its reading-in stands (`state`), the same in a few plain words with how much of it is done
(`line`), the counts behind them (`files`, `steps`, `unreadable`), and what is wrong by cause
(`problems`).

| `state` | What it means | `line` |
| --- | --- | --- |
| `waiting` | The scan is queued. | "Waiting to start" |
| `finding` | The scan looks at each file in the folder. | "Finding clips, 25 percent" |
| `reading` | The jobs on its clips (proxies, then the analysis) are not all finished. | "Reading in, 14 percent" |
| `done` | Every job on its clips finished. | "Read in", or "Nothing read in" |
| `partly` | Nothing runs any more, and some tasks failed or some files were left out. | "ffmpeg is missing", "2 files damaged" |
| `failed` | The scan failed: nothing in the folder was looked at. | "Folder not there", "ffprobe is missing" |

Two more fields say what the line leaves out:

- `waiting`: why nothing moves now, while the folder is not finished and ingest waits for the Mac:
  "This Mac is busy now. Reading in goes on by itself when it is not." Where only the load is high, the steps go on
  over the load limit too: "This Mac is busy now. Reading in goes on all the same, more slowly." The ingest line of `cut0 status --project` names what it waits on (load or memory).
- `wrong`: what went wrong, in whole sentences: "10 tasks failed: ffmpeg is missing. Fix: brew install
  ffmpeg.", "The folder is not there any more. Fix: Put it back."

A scan that cannot read its folder fails and says why, however the folder was added; it is never
taken for an empty one. A folder that holds no media is no failure: its scan is done, and says "No
clips, stills or sound were found in the folder. Fix: Put clips, stills or sound in it."

## See what failed and why

On the board, press E until Settings, then go to Footage, Folders. While something is wrong in a
folder, Footage says Fault and Folders says Not read or Failed in the list on the left. That folder
stands first, with what is wrong in a few words. Choose it to read how much failed, why, the one
step that fixes it, and the files it is about. A task is one piece of work on one clip, as in Final
Cut Pro's Background Tasks: its proxy, its speech, its pictures. Under Analysed, a layer that failed
on clips says on how many and why, also when no clip has it. `cut0 status --project demo` gives the
same from the command line, without the files: `ingest.scans` has one entry for each folder that has
something to say, and `ingest.failures` one for each cause: `{why, steps, clips, line, fix, ready}`.
A failed job is counted in `failed`, never in `finished`.

| `why` | What is wrong | What fixes it |
| --- | --- | --- |
| `ffmpeg`, `ffprobe` | The tool is missing, or is there and does not run. | `brew install ffmpeg`, or `brew reinstall ffmpeg` |
| `macos`, `tools`, `extractor` | cut0 could not build its footage reader, its own tool for speech, pictures and sound: macOS or the developer tools are too old or missing, or the build itself failed. | What [`cut0 doctor`](check-your-mac.md) says for macOS, Developer tools or Footage reader |
| `disk` | The disk is almost full. | Free some space on it |
| `denied` | macOS did not let cut0 open the folder or file. | System Settings > Privacy & Security > Files and Folders |
| `closed` | The permissions of the folder or file do not let cut0 read it. | Change them in Finder, Get Info |
| `gone` | It is not where it was. | Put it back |
| `link` | A link stands where the file was. cut0 does not follow it. | Put the file itself there |
| `damaged` | The file is damaged, or is no clip at all, or some seconds of its picture cannot be read. | Fetch it again and put it in its place |
| `kind` | The file is of a kind cut0 does not read. This is no failure. | Put a copy beside it as MP4, MOV, JPEG or WAV |
| `job-memory`, `job-time` | The job took more memory or time than a job may, and was stopped. | Raise that [limit](limit-heavy-work.md) in Settings, This Mac |
| `job-programs` | The job started more programs at once than a job may, and was stopped. | Try again; if it happens again it is a fault of cut0 |
| `mac-memory` | The Mac ran short of memory, and this was the biggest job. | Try again when less is going on |
| `mac-pictures` | The Mac could not decode or make pictures just then. That says nothing of the clip. | Nothing: cut0 tries again by itself (below) |
| `mac-busy` | A reader failed, and the file reads well by another way: the Mac had too much to do. | Nothing: cut0 tries again by itself (below) |
| `other` | cut0 does not know the cause. It says what the tool said, without any path. | Read those words, then try again |

The names of the files are for you alone: they stand in Settings and in the board's own reads, and
never in the status command or in anything an agent reads.

## How much of the footage is here

An agent works with what cut0 holds, and hears it when that is little of what lies there: "cut0 holds 127 of about 3,400 files of
footage in its folders and beside them", with why for each group: beside the folder the film was given, new in it, still
being copied, in iCloud and not downloaded, of a kind cut0 cannot read, not readable, or left out by you. It stands in the brief, in
`cut0://project/<project>`, in `cut0://footage/<project>` and in what `cut0 kit begin` and `cut0 kit footage` say, from 20 missing files on
that are a tenth of all.

cut0 counts by name and size when it has gone through a folder, when it starts and every 15 minutes, opens no file for it, and waits
while the Mac is loaded. What is beside a folder
is the rest of the folder it lies in. It does not look there where that is your home folder, a whole disk, or one of the folders macOS
makes for you, such as Movies, and another film's folder is not counted. An agent is told no folder's name.

## New files in a folder

Files you put into a folder that is in a film are not read in by themselves. In Settings, under Folders, the folder's row says how many
there are ("1175 clips · 94 New"), and Return (Read In) reads them in. An agent is told the number, however small, and that this is
yours to do. The clips that are in are not read again, one you hold back stays held, and what `--skip` left out stays out, as does what
lies in a folder you took out of the film. A file written to in the last minute, or whose size changed since the last look, is still
being copied: it is counted apart and waits. A folder that is not there, on a disk that is not connected, is not counted until it is back.

## Try again what failed

Put right what is named, then:

- On the board, in Settings, Folders, choose the folder and press Return. cut0 looks at the Mac and
  the files first. While nothing has changed it says "Not tried." and starts nothing.
- From the command line:

```sh
node bin/cut0.mjs ingest --project demo --retry-failed          # what is put right, in every folder
node bin/cut0.mjs ingest --project demo --retry-failed ffmpeg   # only what failed for ffmpeg
node bin/cut0.mjs ingest --project demo --retry-failed all      # every failed job
```

Only what failed is queued, with the moments that are made from it. A task that finished is not run
again, and a folder that is looked through again takes in only the files that are not in yet.

What failed for the state the Mac was in is tried again without you: after 10 minutes, then 40, then about 3 and 11 hours,
and at each start of cut0. One task of a kind goes first. Once it went well the others follow, 40 at a time, behind all other
work, so new footage never waits for them. A file that nothing on the Mac can read is `damaged`, and is not tried again. What
an older cut0 could not read, and the one you have now can, is tried again once by itself.

When a tool that was missing is there at the next start, or at the next `cut0 doctor`, cut0 says that
the tasks can be tried again. It never starts those alone.

## The same clip in another file

A film often holds one recording twice: the camera's file, and the smaller or converted one an editor
works with. cut0 tells as soon as the second file is taken in, before it analyses it. It looks at both
files at a few places, at how the picture changes and at the sound itself, which takes a few seconds. Where
they seem to be one recording it looks at them from end to end (over three minutes: at forty places).
What is said in a clip is not kept waiting for that in a big folder: only the two clips that are looked at next wait. A copy
that was read before it was known to be one cost some seconds and keeps its own words. A search of what is
said still lists the line once, with the other file in `also_in`.

When they are the same recording from the first frame to the last:

- the new file is not analysed again. What was found in the first one is written for it, at the same
  moments on its own frames. Every such run names the clip and the run it comes from (`carried_from`),
  and every record the one it was read from (`derived_from`);
- a moment of both is listed once, under the file with the bigger picture, with the other in `also_in`;
- a use of one counts as a use of both.

What Claude said of a clip for another film on this Mac is written for this one as well, when it is the very same
file ([Stills of clips](../explanation/security.md#stills-of-clips)). Those runs say so (`read_before`), and cost
and send nothing.

Once the loudness and the movement of both are measured from end to end, they are held against each other
once more. If they part ways, the link is undone and the clip is analysed on its own.

A link is made only when the movement says yes and nothing says no. Where little moves, the sound has to
say yes too; sound alone is never enough, because one song lies under many clips. Not linked: another take,
a trimmed file, one at another speed, one with a title burnt in or with other sound, and a clip in which
nothing moves, because nothing in its pictures tells one recording from the next. Two steps look at the
picture again when the first file is smaller than what they read. The library shows the clip once, and says
how many copies of it there are.

Clips taken in before cut0 did this are looked at once, after the next start and when nothing else
is waiting: those with a clip of the same length beside them. Their analysis stays as it is. For over a
thousand made-up 4K videos that took half an hour on a Mac busy with other work, one clip at a time.

The very same file in two films is measured once: what was found in it for the one is written for the other, as that
film's own records. Not when a part of it is held back, and not when the step or its settings changed since
([The same file in two films](../explanation/media.md#the-same-file-in-two-films)).

To have a copy measured by itself, ask for that step again on that clip alone.

## Tune how ingest uses the Mac

These are options of `cut0 serve`:

- `--qos tier|background|utility|off` sets the QoS of ffmpeg and the footage reader. With `tier`, the
  default, proxies run at utility QoS and the analysis at background QoS, but the first look at new
  footage, what else a first cut is made from (what is heard and said, the beats of the songs), the look
  that makes its pictures searchable, and what somebody asked for and waits for (a
  version made to play, a cut with and without a technique, the film file) are only niced. One value sets one QoS
  for every job; `off` sets none. What the owner is looking at (first frames, and the previews the
  owner's board asks for) is never clamped or niced, whatever this says.
- `--load-limit <n>` is the one-minute load average above which ingest jobs and agents' preview
  renders wait: by default the number of cores, at most 20. Jobs also wait while memory pressure is
  high, but for finding new clips and reading when each was filmed, one file after the other. What the owner is looking at never waits for the load. Unless you give a limit of your own
  here, neither do the first steps of footage you just added: finding its clips, their small copies, the
  first look at them, the one that makes their pictures searchable, and what a first cut is made from: when a clip was
  filmed, how loud it is, what is heard and said in it, and the beats of the songs, which come first. Two at a time go
  on, as a Mac with much open has a high load and free cores, and one at a time while 90 percent of the cores' time or
  more is in use. The other steps go on behind them, two at once in all while cores are free and one while they are not,
  where Parallel Jobs is two or more. These steps go before the other analysis for every clip, also with room for all of it: what runs in the
  background gets next to nothing on a Mac that fills up, and would keep the places until it has room again.
  A song is listened to right away, before the small copies of the clips are made: a cut is laid on its beats.
  What is said in the clips is read while the small copies are made too, one step at a time, so that the copies keep
  the rest of the Mac. Folders take turns, so one you just added does not wait for all the clips of the one before.
- How many jobs run at once in all, what one may take and how much memory stays free are set in
  Settings, This Mac, not here: [Keep heavy work inside limits](limit-heavy-work.md).
- `--remux-hevc` copies HEVC video into an MP4 instead of encoding an H.264 proxy, for files that
  need no other change. It is off by default, as HEVC playback in every browser is not checked.

## Hold a clip back

Press `H` on a clip in Footage. No agent is told about it from then on: not its name, its pictures, nor
what is said in it. Its card says "Held Back" in place of its picture, and `H` on it stops holding it back. cut0 shows
a held clip to nobody, not even you: `O` points at its file in Finder, where you can look at it. It says only
which clip it is: its name, file, folder, length and size, and when it was taken. Its name is how you find it,
and no list or count at the left has it for what is in it, until you let it go. A part of
a clip is held with the `hold` action ([Owner actions](../reference/owner-actions.md)). A held clip is not
analysed while it is held. See [The owner, agents and privacy](../explanation/security.md#holds).

You hold the clip, not the file: every other file of it is held too, also one that is taken in later, and
letting one of them go lets all of them go.

Where nothing moves, cut0 cannot always tell whether a file is the held clip or another recording of the same
place. Then it holds that file too, and its card says which clip it looks like. If it is no copy, press `H` on
it: it alone is let go, and it is not held for that again.
