# Follow a work folder

An agent that cuts a part usually saves two things in its own folder: a file that lists the shots
of a version with what each shot is, why it is there and how it joins the next, and a movie of the
version. cut0 can follow that folder, read only, and turn each such file into a version of its
part within seconds. The agent makes no call: cut0 collects.

Nothing is followed until you turn a folder on, and nothing under a folder is listed or read while
it is off. Following a folder writes nothing in it, and never goes through a link out of it.

When your agent works in the folder, the short way is one press: [tell it to use
cut0](connect-an-agent.md#tell-the-agent-to-use-cut0).

An agent may begin the film in a folder of its own inside the one you turned on (`cut0 kit init work/reel`). cut0 finds it
there by its `cut0.project.json`: your Film page plays the cuts that are sent from it, and `cut0 kit` run in the folder you
turned on goes on with it and says so. Once a cut is sent from the folder you turned on, that one is the film's. Better is to
begin there: `kit init` in a folder inside says so.

## Turn a folder on or off

It is an owner action, like every switch, sent from the board (`/api/owner/begin`, then
`/api/owner/finish`):

```json
{"op": "work_folder", "project": "film", "folder": "/Volumes/Work/film", "on": true}
```

A folder Claude Code works in can be named by the name Claude Code gives it instead, so that
nobody types its path:

```json
{"op": "work_folder", "project": "film", "claude_code_folder": "-Volumes-Work-film", "on": true}
```

- `folder` is the absolute path of the folder the versions are saved in. It is kept as its real
  path, class N: it never reaches an agent.
- `claude_code_folder` is the name of one folder exactly as `GET /api/board/claude-code` lists
  it. It is sent in place of `folder`, never with it. cut0 finds the path itself: the newest
  working folder Claude Code wrote on that folder's own session lines, which cut0 reads only while
  the folder's chats are turned on (see
  [where a folder is](claude-code-sessions.md#where-a-folder-is)). A folder cut0 knows the place
  of has `has_path: true` in that read. The path found is checked and kept exactly as a typed one
  is, and `on: false` takes the name too.
- `project` is the cut0 project its versions belong to. One folder feeds one project.
- `on: false` stops it. The versions already found stay as they are.
- Refused: a path that is not a folder, the whole disk or your home folder, and any folder that is,
  holds or sits in cut0's data or key folder, whether the path was typed or found by name and however
  it is spelled; a folder a link has put another in the place of since you said yes (one that is
  followed already is then not read, until it is back);
  `folder` and `claude_code_folder` together; and a name cut0 knows no place for, or whose
  place does not give that name. That last one answers 404 with this fix, and no refusal names a
  path:

  > cut0 does not know this folder's place yet: turn on Read Chats for it, or give the folder's full path.

There is no terminal command for it: the Claude Code connector has none either, and both are
switched from the board.

## What cut0 looks for

Under a followed folder, to a depth of 6 folders, skipping names that start with a dot,
`node_modules`, links, and files over 2 MB. Only what a version is made of counts: up to 20,000 `.json`
files, 20,000 edit lists, 20,000 preview movies and 20,000 folders. Frames, sheets and other files are passed over, however
many there are. Past one of these numbers the newest files are looked at, and `problems` says so. A
folder is listed again when something in it came, went or was renamed, and every five minutes; a file
written in the last day is looked at on every look, the others in turns. cut0 looks for:

- **A version file** is a `.json` file whose top level is an object with a list `"shots"`. Its
  place in the folder and the folder's name mean nothing.
- **Its preview** is a movie with the same name plus `-preview` anywhere under the folder
  (`opening-v2.json` and `renders/opening-v2-preview.mp4`), or the movie the file names in
  `"preview"`, when that is a file inside the folder.

- **An edit list** is a table (`.tsv` or `.csv`) with one row to a shot, in whatever words the agent
  gives its columns ([Edit lists and whole films](#edit-lists-and-whole-films)).

Every other file is ignored.

## Songs

cut0 finds the songs of the film by itself. It looks in the folder that `music_dir` of `cut0.project.json` names, and in folders
called `songs`, `song`, `music` or `soundtrack` right in the folder you turned on, or in the one the film is made in. A file
of music that a cut's list names, or that is asked for by its path, is read in too, wherever in the work folder it lies. What
is shorter than 30 s is no song.

They are songs and not footage. None is listed or counted among the clips, no speech, face or moment is looked for in them,
and no words of them are kept. cut0 reads them where they lie and never copies, changes or moves one. A file that is also in
a footage folder stays the clip it is there. A file that iCloud keeps is not fetched: download it first.

Each is measured once, one after another in the background. `cut0://song/<film>` lists them for a chat by their
ids, with the state of each, and says where to put songs when there are none ([the read](../reference/mcp.md)). It names no
file. Which file is which says this, in the folder of the film:

```sh
cut0 kit song . --names
```

## The version file

```json
{
  "part": "opening",
  "version": "v2",
  "after": "v1",
  "line": "what this version does differently and why",
  "preview": "renders/opening-v2-preview.mp4",
  "fcp": "Opening v2",
  "fps": "24000/1001",
  "preview_from_s": 0,
  "shots": [
    { "media": "IMG_0412.MOV", "in": 12.4, "out": 13.8, "rec": [0, 34], "peak": 13.1,
      "what": "the gate, wide", "why": "sets the place before anyone speaks",
      "method": "match cut", "join": "cut on the snare" }
  ]
}
```

| Field | Needed | What it is |
| --- | --- | --- |
| `shots` | yes | The cut in order. Each shot: `media` (the first 8 characters or more of the clip's id in cut0, or its file name; a short name for a piece cut0 does not hold, such as black, is fine), `in` and `out` (seconds into the clip), and when there are any (each may be null or left out) `peak` (the moment to show for the shot), `what`, `why`, `method`, `join`, `num` (the shot's own label), `keep` (the writing agent's own mark on a shot: cut0 reads it as set when it is anything truthy, shows it, and builds nothing on it), `liked` (see below). |
| `part`, `version` | no | The part of the film and the version's name. Without them they come from the file's name, `<part>-<version>.json`, cut at the last dash. |
| `line` | no | What this version does differently and why. Without it `sub` is used. It is the reason the version carries in the film; given in a later save, it is added to a version that had none. |
| `after` | no | The version this one follows, by name; it becomes its parent when that version was followed too, and it is the version this one is compared with ([What changed since the version before](#what-changed-since-the-version-before)). |
| `from_list`, `from_version` | no | The version this one was tried from: by the list it was copied from, as a path inside the folder, or by its id in cut0. `cut0 kit try` writes them. Such a version is one of its own even where only its sound differs. |
| `asked` | no | What you asked for, in your own words. It stands with the version on the Film page. |
| `preview` | no | The movie of this version, as a path inside the folder. |
| `fcp` | no | The name of the Final Cut project this version is. |
| `title` | no | A title, shown beside the version. |
| `fps` | no | The frame rate the shots' `rec` frames count in: a number, or text like `"24000/1001"`. Without it cut0 uses the project's own frame rate from its Final Cut read: the rate of the Final Cut project the version is tied to, else the one rate every project of the library has. cut0 has no rate of its own. The version's preview and its file for Final Cut Pro are made at this rate. |
| `preview_from_s` | no | How many seconds into the part the version's movie begins. 0 without it: the movie begins at the start of the part. |

A shot may also carry `rec`: its place in the version, `[start, end)` in whole frames counted from
the start of its part, the end not included, each shot starting where the one before ends.

- When every shot has a `rec` and a frame rate is known, `rec` places the shots: a shot's length
  and its times are its place's, whatever its `in` and `out` (a source range may be longer than
  the place it fills). `in` and `out` stay its source range.
- The first `rec` need not start at 0: a version may leave out what comes before it in its part.
  That start is the version's own start inside its part.
- Time no shot covers (after the last shot, or before the first) is not a problem.
- Without a frame rate, or with a shot that has no `rec`, lengths come from `out` minus `in`, and
  the reads say why in `rec_line`. A gap or an overlap between two shots' `rec` is said there too.

A shot may carry `liked`: the writing agent's report that you said you liked the shot. It is
either a text saying when or where you said it (a clock time as text, for one), or an object
`{"said": "...", "quote": "..."}` where `quote` is optional and holds your own words. Left out,
it means you have not said, never that you dislike the shot. cut0 keeps it as
`{said, quote, reported_by: "agent"}`: it is the agent's report of what you said, not your own
record. It is shown and counted, and nothing in cut0 reads it as your verdict or makes a rule of
it.

A shot may say how it is shown, beyond its range. Each is optional, and a file that leaves one
out says nothing about it:

| On a shot | What the file gives | Kept as |
| --- | --- | --- |
| `trans_out` | How the shot goes over into the next: text `"kind:frames"` (`"dissolve:12"`) or `{"kind": "dissolve", "frames": 12}`. A kind alone is fine. `"cut"` says the same as leaving it out. | `transition_out`: `{kind, frames}`, `frames` null when the file gives none. |
| `scale` | Its size in percent, 100 for full size. | `scale`, a number. |
| `speed` | Its speed in percent, as a number or as text (`"50"`, `"50%"`). | `speed`, a number. |
| `reframe` | Where the picture is centred over the shot: text `"seconds:centre;seconds:centre"` (`"0:0.5;1.5:0.3"`) or a list of `{"at_s", "y", "x"}` with `x` optional. `y` runs from 0 at the top to 1 at the bottom, `x` from 0 at the left to 1 at the right. | `reframe`: a list of `{at_s, y, x}`. |

A shot may say where its own sound starts and ends:

| On a shot | What the file gives | Kept as |
| --- | --- | --- |
| `sound_in` | Where its sound starts, in seconds into the clip, like `in`. Smaller than `in` when the sound is heard before the picture is seen (a J-cut). | `sound_in`, a number. |
| `sound_out` | Where its sound ends, in seconds into the clip, like `out`. Larger than `out` when the sound goes on under the next shot (an L-cut). | `sound_out`, a number. |
| `sound_fade_in`, `sound_fade_out` | How many seconds its sound takes to come up, and to go down. | The same names, each a number. |

Give them on every shot you know them for, also where the sound is cut with the picture (`sound_in` the
same as `in`): only then can cut0 say that two versions differ in it. Left out, where the sound starts
or ends is not known, and cut0 says nothing of it, never that there is no J-cut, nor that a word is cut off
there. A value that is no
number, or that leaves no sound under the picture, is named in `left_out`. When the owner asks for a
J-cut or an L-cut where the file leaves it out, the ask tells the agent which of the two to give on
which shot. A chat that [hears cut0 by itself](agents-hear-by-themselves.md) is told of the two once, with
the first version it saves that gives neither. The movie cut0 makes of a version plays them. See
[Techniques](../reference/techniques.md).

The version may give three lists, each in the version's own clock (seconds in its movie), and
may name its edit table:

| On the version | What it is |
| --- | --- |
| `titles` | `[{"from_s", "to_s", "what"}]`: the titles and when each shows. |
| `pieces` | `[{"from_s", "to_s", "file", "what"}]`: a finished rendered piece that covers those seconds. `file` is looked for as the movie is: inside the folder, through no link. Each piece comes back with `found`, and a plain `line` when it is not there. With `shots` it also says what is inside ([below](#what-is-inside-a-rendered-piece)). |
| `meant` | `[{"from_s", "to_s", "what"}]`: the stretches this version means to change. A moment the film shows twice, with one of the two in such a stretch, is no finding: it is counted as meant. |
| `edit_table` | The version's edit table, a tab-separated `.tsv` file, as a path inside the folder ([The two checks](#the-two-checks)). Give `fps` with it: the table counts in frames. |

A list is read whole or not at all: with one entry that cannot be read (no `from_s`, a `to_s`
that is not after it, a piece with no `file`) the whole list is left out and named, so an entry
cut0 could not read is never taken for one that went. An empty list says "none".

### What is inside a rendered piece

A rendered piece is one movie: cut0 cannot see which clips it was made of. Say it, with `shots` on the
piece, in the same fields as a shot of the version. `rec` counts from the start of the piece, in the
version's `fps`:

```json
{ "from_s": 12, "to_s": 18, "file": "pieces/map.mov", "what": "the map",
  "shots": [{ "media": "harbour.mov", "in": 3, "out": 7, "rec": [0, 96] },
            { "media": "gull.mov", "in": 10, "out": 12, "rec": [96, 144] }] }
```

These are uses of their clips like any other. So footage used twice is found across them, a clip that
is only inside a piece is not called unused, and who and what is in the film is counted through them,
in the place of whatever else the version lists for those seconds. A list that cannot be read is named
in `left_out` (`pieces.shots`), and the piece stays. A piece that does not say what is inside counts as
not known (`pieces_not_known`).

An edit list has no such field. There a table beside it, `INSIDE.tsv`, says it: `file`, `media`, `in` and `out` in
seconds of the clip, `from` and `to` in frames of the piece, one line for each clip in it.

### What cut0 finds inside by itself

A rendered picture or sound that a list plays, that cut0 has no clip of and that nobody has explained is held against
your footage on this Mac, in the background, one at a time: once for each state of its file, and again when clips have come and
nothing was found. It finds clips that were cropped, graded, slowed down, joined, cleaned or laid under a
song ([how well](../reference/testing.md)). What it finds counts as used wherever cut0 says whether some seconds are in the film, with
how it is known: `heard in the film inside s4-voice-v1.wav`. Agents that ask through cut0's own door read
`inside a made sound`, as they are given no file names.

What is not sure is said to be so and does not count as used. A picture in which next to nothing moves is
never sure, as another take from the same spot looks the same, nor is a sound of which another microphone may
be the one. What stays unknown is said once in the answers of `find` and on the page of `cut0 kit begin`:
`14 made pieces of the film are not known inside`, with their times in the film. A song, a sound effect (by the role in the list,
or a folder called `music` or `sfx`) and a piece longer than 3 minutes are not looked into. `INSIDE.tsv` goes before what is found.

A shot that lasts shorter than its source range is used for what is seen of it: at its `speed`, from its
`in`. With no `speed` given, only what plays whichever part of the range does is counted.

Fields cut0 does not know the meaning of (`cols`, among others) are left out and named in
`left_out` on the board read, as is any value named above that cannot be read (`fps`,
`shots.rec`, `shots.scale`, `titles` and so on). They are never given a meaning.

## Edit lists and whole films

An agent does not need to know the version file. A table is read as a version when its columns name a
clip, a start and an end or a length, by the words of its header: `clip,in,out,reason` is as good as
`media src_in src_out rec_in rec_out note`. Times may be seconds, frames or timecode; the frame rate is
worked out from the table itself where it gives both. A column that says why (`why`, `reason`, `note`)
is the shot's why, and a line over the header, `# why: ...`, is the version's own. With sound, titles and
gaps in the same table, the pictures are the shots, as they are seen: one on a higher lane covers the one
under it. A sound row of a shot's clip says where that shot's own sound is cut. So does a level on the pictures
(`level_db`, `volume` or `gain`, as in the lists of `cut0 kit`): their own sound plays with them, with the fades of
the row, or is off (`mute`, or a level nobody hears). By that cut0 finds a cut inside a spoken word or line.

- **What it must show.** That it is an edit: places in the film that run on from one another, columns
  only an edit has, or a name that is a part of the film or a version (`opening-v3.csv`). A list of
  songs, of shots found in footage, of laughs or of prints is passed over.
- **What is not sure is not guessed.** The agent that saved it hears once, by the table's name, what is
  missing, and nothing is shown of it. When the newest lists in a folder cannot be read for a day,
  `problems` says so in one line (`kind: "unread"`).
- **Its part and its version** come from the file, its folder and its name: `film-v7/DAY-A.tsv` is v7 of
  Day A, and so is `day-a/v7.tsv`. Words behind a part's name are a try beside that version
  (`DAY-A-without.tsv`: "v7 without"), never a part of their own. A table of no part the film has is
  shown nowhere, and the agent hears so once, unless it is a list of your own: beside the folder in which the
  project says its parts lie, or under the name of a cut that was sent. Only a folder that holds a whole film makes parts: most of
  its tables are parts the film has, or it was sent (`SENT.json` in it names the parts, in their order), as a cut laid from
  a [story](../explanation/stories.md) is, whose parts are called by what happens. A list in such a folder that it does not
  name, as those of a story told before are, is not in that cut.
- **A version is what plays in it, not a file.** A table that plays what a version of its part plays
  already is that version, under the name it has: saved again for the next film, copied to where it was
  sent from, or built from a version file, whose reasons stay. A folder called `sent` or `rejected` is
  kept as a fact of the version (`sent`, `rejected`). One that has a version's name and plays something
  else is a version of its own, named by all its file says (`DAY-A-v3-rejected.tsv`: "v3 rejected"), or
  by a number where that is no more than the name.
- **A cut made again for its sound is another version.** Two tables that differ in their sound are never one.
  Where several version files have the pictures of a table, it goes to the one that says its sound, else to
  the one that was saved nearest to it, before or after, and no file is taken twice. So save a table and its
  version file together.
- **The table an agent works in**, with no version in its name or its folder, is one version
  (`working: true`), changed in place at every save. It takes the name of the first one that plays the same.
- **A table in a folder called `tries`** is a version called by what its name says behind the part:
  `tries/ENDING-at-the-hut.tsv` is "at the hut" of the Ending.
- **A folder with one table to a part is one version of the whole film.** `films` in
  `/api/board/work-folders` lists them, the one made last first: `name`, `made`, `parts` (each with its
  version, and whether it `changed` since the film before), `sent`, `working`. A film saved twice is
  listed once. Where films have a version in their name, a folder without one (`next`, `test`) is a try: its
  versions are there to look at, and it is neither in that list nor ever the newest film.

Which version is in the film is worked out from that, and is never a pick: the one you picked; else the
one in the newest whole film, or one saved later, or your cut in Final Cut where that is the latest. Each
part of the story read says it as `in_film` (`version`, `by`: `pick`, `film` or `newest`, the `film`, and `later`
when it was made after what plays there), and each version the `films` it stood in. Whatever says that a moment
is in the film goes by the same answer: the footage search, the repeats, your kept shots and your rules, how
much of each person, place and thing is in the film, and how long the film is said to be. What plays, and what goes to Final Cut, does
not: that is your cut there until you pick.

A version is held against the film it was made for. One that stands in a whole film is held against the other
parts of that film, not against parts made later; one that stands in none, against the film as it stood when
it was saved. So a shot that went from one part to another between two films is no repeat in either.

Versions that were in a folder long before cut0 looked at it are shown, and no agent is told of them as new.

### Lists of what you liked and what you turned down

An agent that writes down what you say about your footage can keep it as a table beside the versions, one
row to a moment:

```
media     in     out    said           quote
sea.mp4   8.2    9.6    14 May 21:10   the light on the water, keep that
boat.mov  4.5    6      14 May 21:12   yes, this one
```

- **The columns**: the clip, from and to in the clip (seconds, timecode, or frames in a column that says so),
  and your words in `quote`, `words`, `feedback` or `said`. What the agent itself made of it belongs in `why`,
  `reason`, `note` or `comment`: that is shown too, but not as something you said. Words are not needed.
- **When you said it** may stand in `said`, beside a column with the words: `14 May 21:10`, with a year or
  without, in this Mac's time. A moment counts against the films made after that minute. Without it, it counts
  from the day the list first held it. Films copied in one go have the time of the copy, so none of them is
  said to have lost anything.
- **A name cut short** is enough: the first six letters, where one piece of that film begins so. What cut0
  cannot tell is shown with its name and is in no count.
- **Which way it points** is in the name of the file (`liked`, `keep`, `favourites`; `turned-down`,
  `rejected`, `never`) or in a column of its own (`verdict`, with `liked` or `no` in each row). A list that
  says neither, or both, is not read as one. A table with places in a film is an edit, whatever it is called.
- **A changed list is read again** at the next look, and a row taken out of it is gone from here too.
- **It is no rule yet.** Only you see it, on Learned: no agent is given a word of it. There each moment is held
  against every film: which one lost it, or showed it again after you had turned it down. A moment is in a film
  that shows half of it, or half a second, whichever is less.
- **What stands there now.** Open one that a film had and the next one has not: what stood there and what
  stands in the same place now play side by side. The place is told by the shots around it, the nearest
  before and after that both films have. Where the part was built anew there is only what stood there.
- **One press makes them yours.** From then on the agent that saves a version hears what it lost of what you
  liked and what it shows of what you turned down, in one line each: the clip and the seconds.

## What a file becomes

- **A version of its part.** The part is matched by name to a part of the film, ignoring case,
  spaces and dashes (`act-two` is `Act Two`). The version is the same record a version proposed
  through the door is, so the story, the shots read and everything built on them show it.
- **A part the film does not have.** The version is shown all the same: in a new part of the name the
  file gives, after the others. Nothing plays in it, your parts stay as you arranged them, and what cut0
  counts of the film leaves it out until you pick from it or give it its place. When versions of that
  name are in the film already, under a part you have since named anew, it goes to them. The agent is
  told where its version is and which parts the film has. Once its file names one of those, or the agent
  proposes the file by its name (`version_file`) with a part, the version moves there, and the new part goes
  when nothing is left in it. If you have said anything on it (a pick, a note, a verdict, a name), it is
  yours: it stays, its versions with it, and the agent is told so. Add a part of that name, or name one like
  that, and a new part you said nothing on gives its versions to it. Put it together with another, and they
  go along.
- **Several parts of one name.** The version goes to the one that has versions, the first of them in the
  film's order. One that was put into a new part ("Ending 2") because of that moves to it by itself.
- **Work files.** `ending-v5-without-music.json` beside `ending-v5.json` is no version of its own, unless
  it names a part and a version itself.
- **Old files.** In a film that has parts, a file last saved more than a day before cut0 first read it
  makes none: the version is listed in the story's `unplaced` list with its name, until a part of that
  name exists or the file is saved again. The same holds once a film has 40 parts made like this. A
  connected chat that saved it hears so once, at the save or as its turn ends, with the parts the film has.
- **Who made it.** The Claude Code session that wrote the file, when you follow that session too
  ([Follow Claude Code sessions](claude-code-sessions.md)) and its write was kept: its lane,
  `claude-code:<session>`. Otherwise the work folder itself, `work-folder-<n>`.
- **What plays in the film does not change.** Only you pick.
- **Its clips.** A shot's `media` is matched to the project's clips on your side only: first by
  the start of a clip's id (exactly one clip must start so; with two or more none is picked, never
  a guess), then by file name, then by the same name under another type of file (`gate.mov` for a clip
  cut0 holds as `gate.mp4`: exactly one clip of that kind may carry the name, and the shot's range has
  to lie in it; the shot then says so in `clip_line`; the two names a GoPro gives one recording, `GX010532` and `GL010532`,
  count the same way), then by the start of a file name (8 characters or
  more of it: exactly one of the project's files must start so). Where several start so, as with a camera
  that begins all its names alike, the shot takes its clip from an edit list in the same folder that has
  the same shot with the whole name: the same start of the name, the same in and out to half a frame. When
  lists name two, the one at the same place in the part counts, else none. With every clip matched, and each source
  range as long as its place when `rec` places the shots, the version plays from cut0's own clips;
  else it plays from its movie only, and its `refused` says why. A shot whose `media` matches
  nothing (a rendered piece, black) stays in the list, marked `missing`, with its place and length
  from `rec` when there is one. An agent reading the version gets clips by id, and never a path, a file name, or
  what the file says about a shot.
- **Its Final Cut project.** When the newest library read has a project named as `fcp` says, or
  named as the version (`Opening v2` for part `opening`, version `v2`), the version is tied to it and
  plays as that project.

## What changed since the version before

A new version rarely says again why each shot is there. cut0 keeps the reasons alive by itself, and
says what changed, so an agent need only be asked about what is new.

**The version before** is the version the file names in `after`, of the same part. A file that
names none follows the version of its part that cut0 read just before it (files found in one look
are read oldest first). A file that names a version cut0 has not found is compared with nothing,
never with another one instead, and its `before_line` says so; when that version arrives, it is
compared. With no version before nothing below applies, and nothing is an error.

**Which shot is which.** A shot is the same shot as one of the version before when both name the
same piece (the clip cut0 matched, else the same text) and their source ranges overlap by at least
half of the shorter one. A shot with no source range (a rendered piece, black) is matched by its
piece and its `what`. Each shot matches one shot at most, the best overlap first.

**Each shot's `change`:**

| `change` | What it means |
| --- | --- |
| `new` | No shot of the version before is this shot. |
| `same` | It was there, with the same source range (within one frame) and in the same order. |
| `adjusted` | It was there, with the same source range and in the same order, and it is shown another way: its transition, scale, speed or reframe differs. |
| `trimmed` | It was there, and its source range changed. |
| `moved` | It was there, and it stands elsewhere in the order now (`trimmed: true` as well when its range changed too). |
| null | There is no version before. |

Any shot that was there and is shown another way carries `adjusted`, the list of what differs
(`transition_out`, `scale`, `speed`, `reframe`), whatever its `change` is. Only what both files
give is compared: a scale only one of the two versions writes is not said to have changed. Write
it in both for cut0 to tell.

A shot that was there carries `was`: its number, label and source range in the version before,
and what it had there of what is adjusted now.
One frame is the file's `fps`, else the project's own Final Cut rate, else the movie's; with none
known a range is the same only when it is equal.

**Reasons carry.** A shot whose file gives no `why` (left out, or null) and that was in the
version before takes that shot's why, with `why_from`: `{version, shot, id}`, the version and
shot number where the why was first written, however many versions back. A why the file gives
always wins. `"why": false` says "no reason here, and take none over": the shot then has no why
and no `why_from`.

A `method` and a `join` say how a shot is cut against its neighbours, so they are taken over (with
`method_from` and `join_from`) only while the shot is `same` and the shot before it and the shot
after it are `same` too and are the ones that stood there. `false` stops them as it stops a why.
A shot that is `adjusted` is not `same`: how it joins is not taken over from it.

**A liked carries exactly as a why does:** a shot whose file gives no `liked` and that was in the
version before takes that shot's, with `liked_from` naming where it was first written. A `liked`
in the file wins, and `"liked": false` stops it.

**On the version:** `whys` (written in this file), `whys_carried`, `liked` (shots with a liked,
written or carried), and against the version before `new`, `same`, `adjusted`, `trimmed`,
`moved`, `removed` and `lost_liked` (counts; null, not 0, where there is no version before); `before`
(`{id, version, branch, by}`, where `by` is `after` or `order`); and `removed_shots`: the shots
of the version before that are gone, each as that version had it (`shot`, `row`, `media`,
`clip`, `what`, `why`, `source_in_s`, `source_out_s`, `keep`, `liked`). You often say you
liked a shot only after it is gone: this list is where to find it.

**A liked shot that is lost is a warning, never a refusal.** A shot with a `liked` in the version
before that is removed or trimmed in this one is listed on the version as `lost_liked_shots`:
`shot`, `row`, `how` (`removed` or `trimmed`), `what`, `media`, `clip`, its range before (`was`)
and now (`now`, null when it is gone), `said`, `quote`, `reported_by` and `liked_from`. The
version also carries `liked_line`, and `problems` in `/api/board/work-folders` has one line for
it with `warning: true`: "2 shots the owner liked in opening v1 were removed or trimmed in opening
v2". The version is taken in all the same. A shot that only moved is not lost. No warning is
built on `keep`.

**A shot you keep, a part you lock.** A `liked` is an agent's report. To have cut0 watch over a shot
itself, keep it, or lock the part: a file saved here later that loses the shot or changes the part
says so, and by how much. See [Keep a shot, lock a part](keep-and-lock.md).

**Titles and rendered pieces.** When this file and the one before both give `titles`, the
version carries `titles_changed`: `{appeared, gone, moved}`, each a list of titles, a moved one
with `was` (its times before). A title is the same title when its words are the same. Likewise
`pieces_changed` for `pieces`, a piece being the same piece when it names the same file. When
either file leaves the list out, that one is null: nothing is said to have gone.

None of this is written down: it is worked out from the files as they are now, so a file that
arrives late or is saved again changes another version only through the chain the files name.

**What an agent gets.** In its own story read (`cut0://story/<project>`) a followed version's
option carries `followed` with the counts above, `changes` (the `change` of each shot by its
number, with `liked` as the `said` text where one is reported) and `lost_liked_shots` (`shot`,
`how`, `said`). Of the rest it gets counts only, and only of what there is: `shown` (how many
shots give a transition, a scale, a speed, a reframe), `titles`, `pieces`, `pieces_missing`,
`pieces_not_known` (those that do not say what is inside) and `meant` (how many), `titles_changed` and `pieces_changed` (how many appeared, went, moved),
`edit_table` (`status`, `rows`, `faults`, `warnings`), `movie_checks` (`status`, `findings`,
and how many of each kind) and, for a version with a movie and a version before,
`movie_compare` (`status`, the `counts`, and `stretches`: each flagged stretch with its
`kind`, the number it goes by and its seconds). No reason, never your quoted words, no title,
no finding in words, no other word of the file, no name and no path.

## The two checks

Both run with no call from anyone, and what they find is a warning: the version is taken in all
the same.

**The edit table.** When the file names one in `edit_table`, cut0 reads it and runs its edit
table checker on it (overlaps and gaps on the storyline, a source range past the end of its clip,
a length that does not fit its frames at its speed, a clip used twice, a song that does not start
on one of its real starts, a spoken line with no fade). It goes by what cut0 knows of the
project: each clip's length, each song's real starts, and which clips are copies of one another.
A row's clip is matched as a shot's is. Files the table names are never looked for: cut0 opens
nothing outside the followed folder. The version carries `edit_table`:

- `status`: `checked`; `missing` (no such `.tsv` file in the folder); `unread` (it could not be
  opened, or is too large); `not checked` (the version file gives no `fps`: the table is
  checked at the frame rate its own file gives and no other, so none is taken from Final Cut or
  from the movie, and `fps` is named in the version's `left_out`).
- when checked: `rows`, `rows_matched` (rows whose clip cut0 has), `songs_with_starts`, `fps`,
  `faults`, `warnings` and `notes` (counts), `fault_kinds` and `warning_kinds`,
  `findings` (each with `level`, `check`, `row` and the checker's own `message`), and
  `unread_lines` with `parse_errors` when a line of the table could not be read.
- `line`, the same in one sentence: "the edit table of opening v2 has 2 faults (overlap 1,
  source length 1)".

The table is read again whenever it is saved, and checked again whenever the project changes (a
new clip, a new song map). That writes nothing: the version's history does not grow.

**The movie.** When a version's movie appears, or is saved again, cut0 runs its export checks on
it in the background, one movie at a time: silent stretches, black frames and loudness measured
from the file, and what those checks read from the version's own cut in cut0 (cuts that miss a
beat, a fade inside a spoken line, music that stops early, a jump in level across a cut). The
movie plays as soon as it is ready; the checks follow, and the live stream says the movie is
ready only when they have ended. The version carries `movie_checks`:

- `status`: `pending`, `done` or `failed` (with `error`).
- when done: `total` and `kinds` (how many of each kind), `findings` (each with `kind`, `at_s`,
  `time` and one plain `sentence`), `loudness`, `duration_s`, `took_ms`, `at`, `measured`
  (false when the file itself could not be measured) and `with_cut` (false for a version in no
  part: it has no cut in cut0, so only its movie is measured).
- `unsure`: plain lines for what could not be measured (no sound measured before some point of a
  long movie, for one), so that an empty list is never taken for a clean movie.
- `left_out`: how many findings were set aside because they rest on the parts of the whole film
  laid over the movie, which a movie of one part does not have.
- `line`, the same in one sentence.

Times of silent and black stretches are in the movie's own clock; what is read from the cut is in
the version's clock, from its first shot.

Each check adds lines to `problems` in `/api/board/work-folders`, all with `warning: true`: one
for an edit table that is missing, unread, not checked or has findings (`check: "edit table"`),
and one for each kind of thing found in a movie (`check: "movie"`, with `kind` and `count`),
which gives the first finding of that kind in words and how many more there are.

## The movie against the movie before

When a version's movie and the movie of [the version before](#what-changed-since-the-version-before)
are both there, cut0 compares the two, in the background and with no call from anyone. A list of
shots cannot show a render that left a finished title out or a preview that drew no dissolve:
the lists agree and only the pictures differ. What it finds is a warning, never a refusal.

What is compared comes from the two files, shot by shot, each shot at its own seconds in its own
movie (its `rec` frames at the version's frame rate, less `preview_from_s`):

- a shot that is the same, or only moved, is laid over itself where it now lies, and is expected
  to look the same;
- a shot whose range changed is laid over itself for the part of its source both versions play,
  which is expected to look the same; what it plays beyond that is new;
- a shot shown another way (`trans_out`, `scale`, `speed`, `reframe`) is expected to change,
  as is every shot under a stretch the file lists in `meant`;
- a rendered piece in `pieces` is compared with the same piece (the same `file`) in the movie
  before, at the seconds each file gives;
- a shot the version before did not have is new: nothing is compared there.

A shot that does not play its source range as it is (a `speed` other than 100, or a place whose
length is not its range's) cannot be laid over itself by source time. It is compared whole, and
expected to change when its range, its length or how it is shown differs.

Sound is compared only where a shot lies at the same seconds in both movies. Music and a voice
laid over do not move with a shot, and cut0 cannot tell which sound is the shot's own: a shot
that lies elsewhere is compared by its picture alone, and `picture_only` counts those. Where the edit lists
of the two versions say themselves that the sound differs (louder, quieter, another song or another place
in it), a shot that changed in its sound alone is as the file says.

The version's own list is measured against its movie too: a `dissolve` on a shot's `trans_out`
that is a hard cut, a `reframe` that moves and is a still hold (its `at_s` are read from the
shot's start), a title in `titles` that is not in the picture.

The version carries `movie_compare`, null when there is no version before:

- `status`: `pending` (a movie is still being looked at, or the comparison is running),
  `done`, `failed`, or `not compared`, with `line` saying why in one plain sentence: one of
  the two has no movie, a movie cannot be played, a movie is no longer in its folder, or the
  shots of one of them are not placed in its movie (that takes `rec` on every shot and a frame
  rate: the file's `fps`, else the project's own from Final Cut). It is said once and not tried
  again until a file or a movie changes.
- `before`: the version it was compared with.
- when done, `counts`: `changed_not_said` (stretches that changed and that the file does not
  say), `said_not_changed` (changes the file says that look and sound as before),
  `piece_missing` (rendered pieces of the version before that are not in the movie as they
  were), `promised_not_seen` (dissolves, moving reframes and titles the list says and the movie
  does not show), `promised_seen` and `not_measured` (a fixed scale and a speed cannot be
  told from one movie), `pairs` (how many stretches were laid over each other),
  `new_stretches`, `uncovered` (stretches of the movie no shot of the file covers: a movie may
  run before the first shot and after the last, so this is no warning), `gone` (stretches of
  the movie before that nothing took over: removed shots, for one) and `picture_only`.
- `measured_at`, `at`, `took_ms`, and `ran`: false when the answer was already kept for the
  same two movies and the same two files, so no movie was read a second time.

The whole answer is in the shots read of the one version (`/api/board/shots`): there
`movie_compare` also has `pairs` (each with `id`, `expect`, `verdict`, its seconds in both
movies as `old` and `new`, the `stretches` that differ and `by` what: picture, detail or
sound), `new_stretches`, `uncovered`, `gone`, `piece_missing` (with the piece's `file` and
`what`), `promised_not_seen`, `promised_seen` and `not_measured` (a title with its `what`),
both movies' length and frame rate under `old` and `new`, and `measured_line`. A pair is named
by its shot's number in this version (`shot 3`, `shot 3 head`, `shot 3 tail`), a piece by
`piece:#1`.

The comparison keeps its answer where an agent of the project can read it
(`cut0://movie-compare/<project>/<version>`), so it is handed no word of either file: shots,
titles and meant stretches by their number, a piece by a number that stands for its file. Only
your own reads put the words back.

It adds one line to `problems` for each kind it warns of (`check: "movie compare"`, with
`kind` and `count`, `warning: true`): `changed_not_said`, `said_not_changed`,
`piece_missing` and `promised_not_seen`, each with the first one by shot number and time, and
how many more there are.

It is done again whenever either movie is saved again, either file changes, or another version
becomes the one before.

## Reading it on the board

- `GET /api/board/story?project=` shows the version under its part. For a followed version an
  option carries `followed` (`part`, `version`, `title`, `line`, `shots`, `missing`, `whys`,
  `changed`, `revisions`, `fcp`, what changed since the version before: the counts, `before`,
  `removed_shots`, `lost_liked_shots`; and `titles`, `pieces`, `meant`, `titles_changed`,
  `pieces_changed`, `edit_table`, `movie_checks` and `movie_compare`, each null when there is
  none) and its `preview` is the movie beside the file.
- `GET /api/board/shots?project=&version=<version>` lists a followed version's shots in the order
  the file gives them, each with `what`, `why`, `method`, `join` and `peak_s` (null where the
  file gives none and none is carried), `keep`, `liked`, `transition_out`, `scale`, `speed` and
  `reframe` (null where the file gives none), its `change`, `adjusted` and `was`, and `why_from`
  or `liked_from` when its why or its liked is carried; `whys` (how many shots say why in this
  file) with the other counts, `before`, `removed_shots` and `lost_liked_shots`; the version's
  `titles`, `pieces`, `meant`, `titles_changed`, `pieces_changed`, `edit_table`,
  `movie_checks` and `movie_compare` in full; and `line`, the version's own line. Each
  shot has its times three ways: `part_in_s` and `part_out_s` from the start of its part,
  `film_in_s` and `film_out_s` from the version's first shot, and `movie_in_s` and `movie_out_s` in
  the version's movie (the part time less `preview_from_s`); the part and movie times are null
  when `rec` does not place the shots. The read says `placed_by` (`rec` or `in and out`), `fps`
  and `fps_from` (`file`, `final cut`, or `movie` when only the movie's own rate is known),
  `start_s` and `end_s` (the version inside its part), `duration_s` and `preview_from_s`. `version` is the version's id in the story (`b12`) or its
  followed id (`wf...`, for one that is unplaced). `summary` is the count in words.
- `GET /api/board/work-folders?project=` is the one read for the folders themselves: `folders`
  (each with `on`, and `claude_code_folder`: the Claude Code name its path gives, when
  `GET /api/board/claude-code` lists a folder of that name, else null), `versions` (every version found, with its file, part, maker, preview,
  `whys`, the number of its shots that say why in its file, what changed since the version
  before, its `titles`, `pieces`, `meant`, `titles_changed`, `pieces_changed`, and the two
  checks, `edit_table` and `movie_checks`, and `movie_compare`), `no_why` (how many versions have no why on any shot, written or carried, a plain
  number), `films` ([the whole films](#edit-lists-and-whole-films)), and `problems`.
- The live stream (`GET /api/owner/stream`) sends the state `work_folders` when you connect and
  whenever a version appears or changes, its movie becomes ready, or a file that cannot be used
  appears or goes, a version loses a shot with a liked, or a check ends or finds something else: `on`, `versions`, `problems` and `no_why` (counts), `newest` (the 20 versions
  changed last, each with `id`, `project`, `branch`, `part`, `version`, `revisions`, `changed`,
  `preview`, `checks`: `pending`, `done` or `failed` for a movie that plays, else null, and `compare`: where its comparison with the movie before stands, null with no movie or no version before), `problem_list` (20 at most, each with `id`, `project`, `reason`), `line`, and
  `mark`, which changes with anything in them. It carries no path and no file name. When it
  arrives, read the story and `/api/board/work-folders` again: no timer is needed. A movie is
  announced as ready here only when its checks and its comparison have ended: until then its
  `preview` is `pending`, as it is while the movie is looked at. The board reads say what is
  there at any moment, with `pending` on whatever has not ended.

## The movie

The movie beside the file is the version's preview. It is ready as soon as it is found, and it
plays through the same address every preview does (`/media/preview/<id>`), for your board session
or a signed address from a board read. A movie a browser plays (H.264 in an MP4) is served as it
is, from where it lies: nothing is rendered and nothing is copied. Any other movie is made into one
a browser plays, on this Mac, in cut0's data folder. It is never served to an agent and never
leaves this Mac.

The movie begins at the start of the part, or `preview_from_s` seconds into it when the file says
so. A shot's time in the movie is its `rec` start divided by the frame rate, less
`preview_from_s`. The movie may run before the first shot and after the last one: the shots read
gives no shot for those times, and that is not a problem.

## When a file changes

- A changed file updates the same version: there is no second version. Each state of the file is
  kept as an event, so the version's history stays (`revisions` counts them).
- The version plays the shots its file has now, in every read: the story, its shots, a comparison,
  the rules it is measured against, a preview made from now on. When a save names a clip cut0 does
  not have, the version has nothing to play until that clip is there; it does not go on with the
  shots of the save before.
- A file saved with the same content writes nothing. A file put back to what it said before plays
  that again, and is judged by the record already made of those shots.
- A renamed file goes on being its version, when its content, its part and its version's name are
  the same. Renamed and changed in one go, or under the name of another version, it is a new one.
- A removed file leaves its version as it last was. Written again, it goes on with it.
- A file saved empty, cut short while it was saved, or with no shots left leaves its version as it
  was last read, and is listed under [Problems](#problems).
- A restart reads nothing twice, and finds what changed while cut0 was off.
- A save shows within five seconds.

### What you said of an earlier save

What you say of a version is about the shots it had when you said it. When the file plays other
shots since, every read that shows what you said adds `changed_since`: `at`, the time of the save
that changed it, and `line`, "changed since you said this" (an agent reads "changed since the owner
said this"). It is on your verdict, on a pick and on the options you turned down, on a version in
which you kept a shot and on a locked part. A change of words only, or a file put back to what you
judged, is no change.

- **A pick** goes on playing the shots you picked. Pick the version again to take the new ones.
- **A no** holds for the shots you turned down, not for what the file plays after.
- **A kept shot and a locked part** stay what they were, and the new save is checked against them
  as a new version is.

A version of a Final Cut project is told apart in the same way when the project was changed by hand
and read again: another clip, range, place or title is a change; an effect or a volume is not
counted. cut0 plays such a project as it is now, so a pick of it plays the new cut and says that it
changed, and a no to it is no longer held against exports.

## Problems

A file that looks like a version and cannot be used is listed under `problems` in
`/api/board/work-folders`, with a plain reason and an `id`: it is not valid JSON, it has no
shots, none of its shots can be used (with the first fault), it waits for a part of its
name, or cut0 could not keep it as a version at all (with what it refused). A file that held a
version and is empty now, or holds no version now, is listed too, and so is a followed folder that
is gone, or whose newest edit lists cannot be read for a day. Nothing is skipped in silence.

Lines with `warning: true` are about versions that were taken in: a liked shot that was lost,
what [the two checks](#the-two-checks) found, and what
[the movie shows against the movie before](#the-movie-against-the-movie-before).

One shot that cannot be used does not cost you the version:

- A shot with no `why`, `join` or `peak` is an ordinary shot: the read gives null there.
- A shot the file does not say enough about (it names no piece, it has no `in` and `out`, or its
  `in` and `out` give no length) stays in the list in its place, with `missing: true`,
  `unusable: true` and a `missing_line` that says what is wrong with it. The version's `unusable`
  counts them.
- From the first shot with no length on, the shots read gives no film times (`film_in_s` and
  `film_out_s` are null) and no length for the version, rather than wrong ones, and its `summary`
  says where they stop.
- Shots cut0 refuses as a cut of its own clips (an `out` past the end of a clip, for one) leave
  the version in place too: it plays from its movie only, and its `refused` says what was refused.

## Reasons before the pick

You read the why in order to judge, so agents' reasons show on your board before you pick. That is
a setting of the project, `reasons.before_pick`, on unless you turn it off in Settings, under Runs, or
with this action:

```json
{"op": "setting", "project": "film", "name": "reasons.before_pick", "value": false}
```

Off, reasons wait for your pick as they did before (or until you ask to see them with `reveal`).
Followed versions and versions proposed through the door obey it alike: a version's line and each
shot's `why` are the reasons. What one agent reads of another's reasons does not change with it.
