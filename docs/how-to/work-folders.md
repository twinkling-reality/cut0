# Follow a work folder

An agent that cuts a part usually saves two things in its own folder: a file that lists the shots
of a version with what each shot is, why it is there and how it joins the next, and a movie of the
version. cut0 can follow that folder, read only, and turn each such file into a version of its
part within seconds. The agent makes no call: cut0 collects.

Nothing is followed until you turn a folder on, and nothing under a folder is listed or read while
it is off. cut0 never writes in the folder and never follows a link out of it.

## Turn a folder on or off

It is an owner action, like every switch, sent from the board (`/api/owner/begin`, then
`/api/owner/finish`):

```json
{"op": "work_folder", "project": "film", "folder": "/Volumes/Work/film", "on": true}
```

- `folder` is the absolute path of the folder the versions are saved in. It is kept as its real
  path, class N: it never reaches an agent.
- `project` is the cut0 project its versions belong to. One folder feeds one project.
- `on: false` stops it. The versions already found stay as they are.
- Refused: a path that is not a folder, the whole disk or your home folder, and any folder that is,
  holds or sits in cut0's data or key folder.

There is no terminal command for it: the Claude Code connector has none either, and both are
switched from the board.

## What cut0 looks for

Under a followed folder, to a depth of 6 folders and 20000 entries, skipping names that start with
a dot, `node_modules`, links, and files over 2 MB:

- **A version file** is a `.json` file whose top level is an object with a list `"shots"`. Its
  place in the folder and the folder's name mean nothing.
- **Its preview** is a movie with the same name plus `-preview` anywhere under the folder
  (`opening-v2.json` and `renders/opening-v2-preview.mp4`), or the movie the file names in
  `"preview"`, when that is a file inside the folder.

Every other file is ignored.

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
| `line` | no | What this version does differently and why. Without it `sub` is used. |
| `after` | no | The version this one follows, by name; it becomes its parent when that version was followed too, and it is the version this one is compared with ([What changed since the version before](#what-changed-since-the-version-before)). |
| `preview` | no | The movie of this version, as a path inside the folder. |
| `fcp` | no | The name of the Final Cut project this version is. |
| `title` | no | A title, shown beside the version. |
| `fps` | no | The frame rate the shots' `rec` frames count in: a number, or text like `"24000/1001"`. Without it cut0 uses the project's own frame rate from its Final Cut read: the rate of the Final Cut project the version is tied to, else the one rate every project of the library has. cut0 has no rate of its own. |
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

Fields cut0 does not know the meaning of (`cols`, among others) are left out and named in
`left_out` on the board read, as is an `fps`, a `preview_from_s`, a `rec` or a `liked` that
cannot be read. They are never given a meaning.

## What a file becomes

- **A version of its part.** The part is matched by name to a part of the film, ignoring case,
  spaces and dashes (`act-two` is `Act Two`). The version is the same record a version proposed
  through the door is, so the story, the shots read and everything built on them show it.
- **Never a guess.** A version whose part matches no part of the film is listed in the story's
  `unplaced` list with its name, and waits. Once a part of that name exists it is placed there.
- **Who made it.** The Claude Code session that wrote the file, when you follow that session too
  ([Follow Claude Code sessions](claude-code-sessions.md)) and its write was kept: its lane,
  `claude-code:<session>`. Otherwise the work folder itself, `work-folder-<n>`.
- **What plays in the film does not change.** Only you pick.
- **Its clips.** A shot's `media` is matched to the project's clips on your side only: first by
  the start of a clip's id (exactly one clip must start so; with two or more none is picked, never
  a guess), then by file name, then by the start of a file name (8 characters or more of it:
  exactly one of the project's files must start so). With every clip matched, and each source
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
| `trimmed` | It was there, and its source range changed. |
| `moved` | It was there, and it stands elsewhere in the order now (`trimmed: true` as well when its range changed too). |
| null | There is no version before. |

A shot that was there carries `was`: its number, label and source range in the version before.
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

**A liked carries exactly as a why does:** a shot whose file gives no `liked` and that was in the
version before takes that shot's, with `liked_from` naming where it was first written. A `liked`
in the file wins, and `"liked": false` stops it.

**On the version:** `whys` (written in this file), `whys_carried`, `liked` (shots with a liked,
written or carried), and against the version before `new`, `same`, `trimmed`, `moved`, `removed`
and `lost_liked` (counts; null, not 0, where there is no version before); `before`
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

None of this is written down: it is worked out from the files as they are now, so a file that
arrives late or is saved again changes another version only through the chain the files name.

**What an agent gets.** In its own story read (`cut0://story/<project>`) a followed version's
option carries `followed` with the counts above, `changes` (the `change` of each shot by its
number, with `liked` as the `said` text where one is reported) and `lost_liked_shots` (`shot`,
`how`, `said`). No reason, never your quoted words, no other word of the file, no name and no
path.

## Reading it on the board

- `GET /api/board/story?project=` shows the version under its part. For a followed version an
  option carries `followed` (`part`, `version`, `title`, `line`, `shots`, `missing`, `whys`,
  `changed`, `revisions`, `fcp`, and what changed since the version before: the counts, `before`,
  `removed_shots`, `lost_liked_shots`) and its `preview` is the movie beside the file.
- `GET /api/board/shots?project=&version=<version>` lists a followed version's shots in the order
  the file gives them, each with `what`, `why`, `method`, `join` and `peak_s` (null where the
  file gives none and none is carried), `keep`, `liked`, its `change` and `was`, and `why_from`
  or `liked_from` when its why or its liked is carried; `whys` (how many shots say why in this
  file) with the other counts, `before`, `removed_shots` and `lost_liked_shots`; and `line`, the
  version's own line. Each
  shot has its times three ways: `part_in_s` and `part_out_s` from the start of its part,
  `film_in_s` and `film_out_s` from the version's first shot, and `movie_in_s` and `movie_out_s` in
  the version's movie (the part time less `preview_from_s`); the part and movie times are null
  when `rec` does not place the shots. The read says `placed_by` (`rec` or `in and out`), `fps`
  and `fps_from` (`file`, `final cut`, or `movie` when only the movie's own rate is known),
  `start_s` and `end_s` (the version inside its part), `duration_s` and `preview_from_s`. `version` is the version's id in the story (`b12`) or its
  followed id (`wf...`, for one that is unplaced). `summary` is the count in words.
- `GET /api/board/work-folders?project=` is the one read for the folders themselves: `folders`
  (each with `on`), `versions` (every version found, with its file, part, maker, preview,
  `whys`, the number of its shots that say why in its file, and what changed since the version
  before), `no_why` (how many versions have no why on any shot, written or carried, a plain
  number), and `problems`.
- The live stream (`GET /api/owner/stream`) sends the state `work_folders` when you connect and
  whenever a version appears or changes, its movie becomes ready, or a file that cannot be used
  appears or goes, or a version loses a shot with a liked: `on`, `versions`, `problems` and `no_why` (counts), `newest` (the 20 versions
  changed last, each with `id`, `project`, `branch`, `part`, `version`, `revisions`, `changed`,
  `preview`), `problem_list` (20 at most, each with `id`, `project`, `reason`), `line`, and
  `mark`, which changes with anything in them. It carries no path and no file name. When it
  arrives, read the story and `/api/board/work-folders` again: no timer is needed.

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
- A removed file leaves its version as it last was.
- A restart reads nothing twice.
- A save shows within five seconds.

## Problems

A file that looks like a version and cannot be used is listed under `problems` in
`/api/board/work-folders`, with a plain reason and an `id`: it is not valid JSON, it has no
shots, none of its shots can be used (with the first fault), its part matches no part of the
film, or cut0 could not keep it as a version at all (with what it refused). A followed folder that
is gone is listed too. Nothing is skipped in silence.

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
a setting of the project, `reasons.before_pick`, on unless you turn it off:

```json
{"op": "setting", "project": "film", "name": "reasons.before_pick", "value": false}
```

Off, reasons wait for your pick as they did before (or until you ask to see them with `reveal`).
Followed versions and versions proposed through the door obey it alike: a version's line and each
shot's `why` are the reasons. What one agent reads of another's reasons does not change with it.
