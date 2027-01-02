# Story read

The film as a tree of scenes, the threads that run across them, each scene's choices and versions,
and who works where. See [Story records](../explanation/story-records.md#the-film-as-scenes) for
the ideas behind it.

| Caller | Read |
| --- | --- |
| The owner's board | `GET /api/board/story?project=<id>[&scene=<id or key>]` |
| An agent | `read` of `cut0://story/<project>` or `cut0://story/<project>/<scene>` |

With a scene, the tree starts at that scene; `threads`, `proposals`, `earlier`, `prior_routes` and
`working` keep the ones that touch or led into a scene in it, and `unplaced` is empty. Both callers get the same shape.
An agent's read follows the door's rules: a class P record it may not see reads as
`{"withheld": "class P: ..."}`, held media as `{"withheld": "about media the owner holds"}`, and
reasons it may not see yet as `"hidden until you pick"`. Preview URLs are the owner's only.

On the owner's board reasons show before the pick unless the project's setting
`reasons.before_pick` is off. A version followed from a work folder
([Follow a work folder](../how-to/work-folders.md)) carries `followed` on its option and plays the
movie saved beside its file (`films` on the owner's read says in which whole films it stood, the newest first: `[{"id", "name", "at"}]`;
an agent's read of the same option carries `followed` with counts,
the `change` of each shot, when a liked was said, how much its checks found and which stretches of its movie are flagged against the movie before, and no movie). That preview has no `request`; its `still`, for the owner,
is the request of its first picture (`POST /api/board/stills`): the first one of that movie that is not black, or, when the movie cannot be
played, of the first shot cut0 holds the clip of. One that waits for a part of its name is listed in `unplaced`
with `kind: "followed"` and its name.

An option whose version the owner's kept shots or locked parts reach carries `keeps`: what it breaks
of them, or that it holds them. Its fields are in
[HTTP API](http-api.md#what-a-version-breaks-of-what-the-owner-keeps). An option the owner picked or
turned down, and an option's `verdict`, carry `changed_since` when the version plays something else
since ([what he said of a version that changed since](http-api.md#what-the-owner-said-of-a-version-that-changed-since)).

## The answer

| Field | What it holds |
| --- | --- |
| `project` | The project id. |
| `scene` | The id of the scene asked for, when one was. |
| `film` | The tree: the film itself (`id` `film`), or the scene asked for, as a scene (below). |
| `threads` | The live threads (below). |
| `proposals` | Agents' scene changes waiting for the owner (below). |
| `earlier` | Scenes a change ended, with where their material went (below). |
| `prior_routes` | Earlier whole-film routes dropped before the active structure, with each piece tied to the scene that replaced it (below). |
| `working` | Who works where (below). |
| `connected` | On a read of the whole film: the chats connected to this work, each lane with a live token that writes only here, as `{lane, by, scene, thread, since}`. Never a token. The owner's `disconnect` action ends one. |
| `called` | For the owner, on a read of the whole film: what those chats are called where cut0 knows their program, `{lane: name}`, such as `Claude Code`, and `Claude Code 2` for a second one; left out when there is none. |
| `names` | For the owner, on a read of the whole film: what the board calls the chat a lane is in, and the film with it, for each lane that made something in the film: the title of its work, else its program, else its number (`{ lane: name }`). A lane under a chat goes by the chat. |
| `unplaced` | Choices on no scene, decisions the reader may not see, and, for the owner, the two versions of each run started on no scene (`run:<run>`). A run the owner started on a scene has its choice in that scene's `choices`, its options carrying a `preview` as a version's do; agents never read a run's choice. |
| `line` | One plain line: how many scenes and choices, how many wait for the owner's pick, and how many scene changes wait for an answer. |

## A scene

| Field | What it holds |
| --- | --- |
| `id` | `film`, or `sc<n>` (`sc<n>-<k>` for the second and later scene one change made). |
| `key` | The name as a slug, for agents to name the scene by; the id when the name is class P or has no letters or digits. |
| `name` | The name (empty for the film). Withheld from an agent when it is class P and not shared. |
| `role` | What the scene does in the story (1 to 3 words, from no fixed list): `{text, by, time}`, `{withheld, by, time}` when class P and not shared with an agent, or null. Set by the owner (`scene` `role` action, `film` `parts[].role` or `patch` `upsert_part`, or an owner verdict accepting or editing a `scene.role` claim) or proposed by an agent (`scene.role` claim on `cut0://scene/<project>/<scene>` or `film_parts` `parts`/`patch`). An owner-set or owner-cleared role takes precedence over agent claims. |
| `line` | One short line (1 to 300 characters) explaining why the scene is in the story: `{text, by, time}`, `{withheld, by, time}` when class P and not shared with an agent, or null. Set by the owner (`scene` `line` action, `scene` `add` with `line`, `film` `parts[].line` or `patch` `upsert_part`, or an owner verdict on a `scene.line` claim) or proposed by an agent (`scene.line` claim on `cut0://scene/<project>/<scene>` or `film_parts` `parts`/`patch`). An owner-set or owner-cleared line takes precedence over agent claims. |
| `parent` | The scene it sits in; null for the film. |
| `depth` | 0 for the film, 1 to 4 below it. |
| `planned_after`, `planned_position` | Intended slot for an unbuilt/unplaced part: `planned_after` is `"start"`, a live scene id, or null (explicitly set via `scene` `add`/`planned_after`, `propose` decisions/branches/claims, or `film`/`film_parts`); `planned_position` is the 0-based slot index among siblings for an unbuilt part with an explicit planned or placed slot, and null for built scenes or truly unplaced parts. |
| `film_in_s`, `film_out_s`, `duration_s` | Where it sits in the film as it plays, in seconds. The film times are null for a scene inside one whose pick plays instead. |
| `plays` | What it plays: `{"from": "pick", "version", "ruling"}` (`version` is `{"branch"}` or `{"decision", "option"}`), `{"from": "scenes"}` (the scenes inside it, in order), `{"from": "cut"}` or `{"from": "nothing"}`; with `covered_by`, the scene around it whose pick plays instead, and `changed_since` (`at`, `line`, `plays`: `as picked` or `as it is now`) when the picked version changed after the pick. |
| `cut` | What it plays when nothing is picked: `{"pieces": [...], "duration_s", "made"}` (below). Null for a scene with scenes inside it, and for one with no cut. |
| `preview` | A preview of what it plays (its first 60 seconds, to the last frame at or before 60 s at the frame rate the version counts in, else the film's, else the one most of its clips have): `{request, id, status, url, line}`, as an option's. The owner's read of one scene (`&scene=`) queues that scene's when it is not made yet and answers at once. A read of the whole film, and the scenes inside the one read, only look previews up. An agent's read queues nothing and gets no `url`. Unfinished preview and still requests persist across daemon restarts and resume on startup, re-checked against current holds, with owner-QoS renders running strictly ahead of agent renders. `status` is one of: `not made` (nothing has asked for it yet), `pending` (queued or being made), `waiting` (the owner's queue is full for now: it joins the queue by itself, with `line`), `ready` (with `url` for the owner), `failed`, or `none` (it cannot be shown, with `line`). Null when the scene plays nothing, and for an agent when it plays held media. |
| `choices` | Its choices (below): decisions on it, `versions:<id>`, `order:<id>`. |
| `in_film` | Which version of it is in the film: `{"version", "by", "film"}`, or null for a scene with no version. `version` is the id of an option of its `choices`. `by` is `pick` (the owner's own), `film` (it stands in the newest whole film an agent saved in a followed folder, or is the one that plays in Final Cut now) or `newest` (nothing says so: the one saved last). `film` is that whole film, `{"id", "name", "at"}`, or null. `later` is true where it was made after the cut the film itself plays there, which `plays`, `cut`, `preview` and the film times are of. Owner's read only; nothing is picked by it. |
| `notes` | Its standing notes (below), with those on the scenes a change ended whose material it now holds. The film's are the notes on neither a scene nor a thread. |
| `threads` | The ids of the live threads that span it or a scene around it. |
| `working` | The lanes whose work holds it (as in `working`). |
| `suggested` | For a scene that plays its cut from a Final Cut project: the boundaries cut0 suggests (below). Empty for any other. |
| `suggested_op` | When `suggested` is non-empty and `depth` is less than 4: the ready `scene` `divide` op (`{"op": "scene", "project", "action": "divide", "scene", "at_s": [...]}`) using exact fraction strings from `suggested[].at` to accept every suggested boundary in one owner act. Null otherwise. |
| `children` | The scenes inside it, in order. |

### A piece of a cut

| `kind` | Fields |
| --- | --- |
| `final-cut` | `sequence` (the project's asset id), `run` (the newest library read it is read from), `in_s`, `out_s` (on the project's timeline), `in` and `out` (each `{"item", "offset_s"}`, the clip on the primary storyline a boundary is anchored to and how far into it, or `"start"` or `"end"` of the project), and `moved`: lines saying why a boundary moved or why the piece plays nothing. A boundary keeps its frame of the material: when its clip starts later or earlier in its media (a head trim), it moves with it; when its clip was cut out, it moves to the start of the next clip still there; when its frame was trimmed away, to the clip's edge. Pieces of one project play in the order of the film's scenes and never overlap: a clip moved in Final Cut past another leaves a scene playing only what no scene before it plays, and `moved` says so. |
| `ranges` | `ranges`: `cut0://range/<asset>/<in>-<out>` addresses in order. |

A piece an agent may not see reads as held media. `made` says how the cut came to be: `final-cut`
(the owner's project, chosen with the `film` op), or `split`, `divide`, `merge` or `boundary`
(carried from what played before the change).

### A suggested boundary

`{"at_s", "film_s", "at", "film", "basis": [...], "op": {...}, "still": {...}}`: a time into the
scene (`at_s` in seconds and `at` as an exact fraction string), the same time in the film (`film_s`
in seconds and `film` as an exact fraction string, both null when covered by a pick), what it rests
on (`gap`, `chapter`, `marker`, `transition`, `song section`, `song stop`, and `edit` when it was
moved to the nearest edit within half a second), the owner op that accepts it (`divide` for a
section as the `film` op made it, `split` for a scene cut from one), and `still`: a ready preview
and stills request (`{"project", "recipe": "range", "of": ...}`) with exact fraction times for the
part starting at this boundary up to the next suggested boundary (or the end of the scene), capped
to 60 seconds on the first video or project segment's frame grid, or null for an agent when that
part contains held media. Song sections and stops come from observations `music.section` and
`music.mark` on the media the scene plays. Gaps, chapter markers, transitions and song sections and
stops suggest a boundary. An ordinary marker suggests none by itself (an edit may carry hundreds);
one where something else suggests a boundary is listed in its `basis`. `scene.suggested_op` carries
the single `divide` op that accepts all of a scene's suggested boundaries at once (with their exact
`at` fractions) when `depth` is less than 4. Nothing is applied until the owner sends an op.

## A choice

| Field | What it holds |
| --- | --- |
| `id` | A decision id, `versions:<scene>`, `order:<scene>`, or `run:<run>`. |
| `kind` | `decision`, `versions`, `order` or `run`. |
| `by`, `time` | Who asked or most recently updated the choice (`{"owner": true}` or roster `{lane, role, name, mark}`), and the ISO timestamp when it was raised or last updated (class P safe). Present on every choice kind (`decision`, `versions`, `order`, `run`). |
| `choice` | A decision's choice key. |
| `run` | A run choice's run. |
| `about` | For a decision that names the shots it is about: `{side, duration_s, preview}`, all of them in order as one preview. |
| `question`, `context` | A decision's words, and a run's title as its question; null for the others. |
| `status` | `open`, `picked`, `rejected`, `delegated`, `relayed` or `withheld`. |
| `ruling` | The precedent that settled it (withheld when the reader may not see it), or null. |
| `model` | When settled, the exact model that gave the relayed ruling (or null for a direct owner ruling). |
| `relayed` | On the owner's read of a `relayed` choice: `{by, time, text}`, who passed the ruling on from the owner's chat, when, and the owner's words (null without them). The owner's own `story_pick` settles it. |
| `options` | Its options (below). |
| `compare` | For 2 to 4 options that can be shown: `{options, request, id, status, url}`, one grid preview of them played together on one clock. |
| `withheld` | For versions: how many more versions there are that the reader may not see. |
| `reasons` | For a run: where its reasons are. |

A decision the reader may not see reads as `{id, kind, withheld}`. `versions:<scene>` holds the
versions of the scene no decision's option shows, and is picked with `story_pick`. `order:<scene>`
holds the scene's current order and each agent's proposed order for it, and is answered with
`scene_answer` on the proposal.

### An option

`{id, label, direction, why, by, time, branch, version?, parent, sequence?, current?, state, built_s, row, held, held_by, held_time, held_options, held_about?, hold_response, song?, side, duration_s, steps, preview, checks?, reasons, status}`. `direction` is one short line (1 to 8 words) from the maker describing what this version does differently, or null. `why` is the maker's reason when the choice is picked or revealed (or when read by its maker), and null while hidden. `state` (`"done"`, `"building"`, `"not built"`, `"superseded"`, or null), `built_s` (seconds built so far, or null), `row` (short string naming the row or step being built, or null), `held` (short string naming what the version waits on, or null), and `held_options` (2 to 12 structured choices `{id, label, note?, recommended?, branch?}`, with `note` and `recommended` hidden under blind audition until revealed) are set explicitly by the owner or the version's authoring lane and are never guessed by the daemon. While held, `held_by` (roster `{lane, role, name, mark}` or `{"owner": true}`) and `held_time` record who raised the hold and when (preserved even if `built_s` updates later); once answered, lifted, or declined via `hold_answer`/`hold_lift`/`hold_decline`, `hold_response` holds the owner's response (and `hold_decline` sets `status: "rejected"` without picking another option). When a `version_state` event is class P, `row`, `held`, and `held_options` read as withheld for agents until the owner turns on `share.private`; a class P version branch is withheld as a whole. `by` is who
wrote the record: `{"owner": true}` for the owner's, else the lane's or the run's `{lane, role,
name, mark}`, whatever it plays (a version of one range of the owner's timeline is still the lane's
that made it). `time` is when the version was made; one followed from a work folder is of the time its file was saved, however much later
cut0 read it, and never later than that. `date` is the same as a day and minute of this Mac, on a version from Final Cut or a work folder.
`branch` and `parent` come with a version; on a decision choice, options that reference a branch (explicitly via `options[].branch`/`version`, via `branch.option`, by matching `id` or media, or by unique visible label) also carry `branch` (or export `version`) and inherit its preview `side` and `checks` when omitted. `sequence` (the Final Cut sequence asset
id) and `current` (boolean) appear on Final Cut project versions grouped or patched through `film`
(`parts` or `patch`) or `film_parts` (`parts` or `patch`). A `"not built"` version with no sequence yet has `side: null`, `preview: null`, and
its planned `duration_s` (or null). `side` is what a preview shows, withheld when it
holds media the owner holds. `checks` summarizes per-version craft findings (when any). `before` is what stands against it before anybody watches
it, left out where nothing does: `{lines: [{kind, count, text}]}`, with `kind` `said` (the person said no to something in it, or was not
sure), `cause` (shots with no cause given), `again` (clips that come back within seconds), `still` (shots from clips never seen in motion)
or `looked` (shots from clips nobody looked at). Where each of them is stands in the read of the cut on the Film page
([HTTP API](http-api.md), `/api/board/film-cut`). `unlooked` is `{shots, of}`, how many of its shots are from clips nobody looked at. `steps` are the `{id, do}` of the steps made for it. `reasons` is
`{recommended, note, rationale, why, steps: [{id, why}]}`, or `{"withheld": "hidden until you pick"}`
until the owner picks or looks; a lane reads its own. `status` is `open`, `picked`, `not picked`,
`rejected` or `withheld`. An option of an order choice has `order` (the scene ids) and `time` in place of
`side`, and its `id` is `current` or a proposal id. An option of a run has `version` (the export),
`direction`, `why` (when picked or revealed, else null), and `downloaded` (the ISO timestamp when
that export was first downloaded on the board, or null).

### What a question plays

A question about a song or a shot is heard and seen where it is asked. Nothing is made before the
owner presses Space on it.

- `about` on a decision, and `held_about` on an option that is a held version: the shots the question
  is about, as `{side, duration_s, preview}`.
- An answer with a song has `song: {asset, song_in_s, at_s, silent?}`, and its `side` and `preview` are the
  pictures with the song under them, starting at `at_s` on their own clock. The pictures are the
  answer's own (its version or `media`), else what the question is about, else the version it is asked
  of, else what the scene plays now; they are the same for every answer that names none. With no
  pictures at all the song plays alone, 30 s at most. The pictures keep their own sound.
- `song.silent` says why the song is not heard: `on hold`, or `no file` when cut0 has none to play.
- `at` in the record places the song, and is refused when the pictures have ended by then. Without it, `film_in` does where the scene's place in the film
  is known; with neither, the song starts with the pictures.
- Pictures longer than a preview play from 3 s before the song comes in.
- An option whose `media` is one range of a sound file is read as a song.
- Each entry of `held_options` with `media` or `song` has `side`, `duration_s`, `preview` and `song`
  as a decision's option has.

To an agent, a song or a shot about media the owner holds reads `{"withheld": ...}`, with no preview.
In the owner's preview what is held is silent and unseen, as in any other. Answers that differ by
their song have no grid (`compare`).

## A note

`{id, text, time, by}`: a standing precedent of kind `note` on the scene, the thread or the film,
with `from` (the scene it was written on) when it was written on a scene a change ended.
`by` is `{"owner": true}`, or `{"relayed": true, "lane"}` for the owner's words a lane relayed. A
class P note reads as withheld for an agent until the owner shares class P. The owner adds one with
`{"op": "precedent", "project", "kind": "note", "text", "scene": <id or key>}` (or `"thread":
<id>`) or pins one to a timeline time with `{"op": "note", "project", "sequence", "t", "text"}`;
a note on a scene reaches the scenes inside it, and a note on a thread every scene it spans.
Time-anchored notes carry an explicit open-until-answered lifecycle read via
`GET /api/board/notes?project=<id>[&scene=<id>][&status=open|answered|all]` and
`cut0://notes/<project>[/<scene>]`: a note remains `status: "open"` until a subsequent branch or
export declares `answers_notes: [noteId, ...]`, or a cut is sent with a reply to it (`cut0 kit send
--replies`, or `cut0 kit used --replies` for a cut made outside, kept in the cut's `SENT.json`; `latest_answer` is then `{id, kind: "cut", text, ...}`),
and the owner can verify or reopen it via `note_verify` / `note_reopen`. A note on a version that
plays something else since the owner wrote it carries `changed_since: {at, line}`, and so does its
`owner_state` when the answer the owner checked or opened again changed since.
A note on a scene a split, merge, unnest or boundary change ended stays with it in `earlier`, shows
on the live scenes its material went to, and still reaches the lanes that work there.

## A thread

`{id, name, purpose, kind, by, status, spans: [{scene, line}], film: [[in_s, out_s], ...], notes,
working}`. `kind` is one of `"song"`, `"clip sound"`, `"voice"`, `"look"`, or null when unset.
`spans` are the scenes it spans as they stand: a span on a scene a change ended reads as
the scenes its material went to. `film` is where those scenes play in the film, joined where they
touch. `by` is `{"owner": true}` or the lane's `{lane, role, name, mark}`. A class P thread reads
for an agent as `withheld` in place of its name, purpose and kind, with its spans' scenes only.

## A prior route

`{id, name, sequence, duration_s, dropped_at, why, pieces: [{name, sequence, duration_s, replaced_by, live_replaced_by, why}], by, time, class}`: an earlier whole-film route dropped before the active structure. `sequence` is the route's sequence asset id in the project, or null; `duration_s` is its length in seconds (from input or the library read of `sequence`), or null; `dropped_at` is the date or ISO timestamp when it was dropped (defaulting to the event time); `why` explains why it was dropped. Each entry in `pieces` holds its ordered `name`, optional `sequence`, `duration_s`, `replaced_by` (the scene id that replaced it, or null when dropped without replacement), `live_replaced_by` (the live scene ids after any subsequent split, merge or unnest), and optional `why`. A class P prior route reads for an agent as `{id, by, time, class, withheld}` until the owner turns on `share.private`. On a single-scene story read, `prior_routes` keeps routes whose pieces resolve into that subtree.

## A proposal

`{id, action, by, time, status, reasons, ...}`, with the action's own fields as the `scene` op
takes them (`scene`, `scenes`, `parent`, `after`, `planned_after`, `at_s`, `name`, `names`, `children`, `class`).
`reasons` is `{"reason"}`, or `{"withheld": "hidden until you pick"}` for another lane until the
owner answers or looks (the `reveal` op with the proposal's id). The reason waits the same way
wherever the owner's board shows the call that proposed it: the activity log, a lane's calls and
the live stream. A class P proposal reads for an agent as `withheld` in place of its fields.

## An earlier scene

`{id, name, ended: {action, event, time, into}, choices, notes}`: `into` lists the scenes its
material is in; its versions stay in `choices`, and one can be the parent of a new version of a live
scene; its notes stay in `notes`. A lane given a scene a change made is briefed on the versions and
open decisions of the scenes it came from. A scene that only a question had made ends with the
question when it is taken back (`action: "withdraw"`, nothing in `into`), and is there again, with the
same id, as soon as a record names it.

## Who works where

`{lane, by, scene, thread, run, since, reported?}`: the newest work of each lane with a live token, either given a
scene or a thread when its token was minted or its run started (a later mint without either ends
it), or reported by the lane via `lane_checkpoint` (`reported: true`, validated against live scenes without widening write permissions). `by` is the lane's `{lane, role, name, mark}`. A scene's work holds the scene and the scenes
inside it; a thread's, the scenes it spans and the scenes inside them.

## The first cut

`GET /api/board/film?project=` and `cut0://film/<project>` answer `{project, projects, chosen,
library_parts, suggested, line}`. `projects` are the projects of the newest read of each library (excluding
reference sequences such as compound, multicam and synchronized clips), each
`{sequence, duration_s, rate, saved}`, with `name` and `event` (its event folder, always captured as
class P on every library read) for the owner, and for agents when the owner shares class P.
`library_parts` groups each event folder's projects into parts with the newest saved project as
`current` and older ones as `superseded` versions. `suggested` is `{sequences, op, parts, parts_op}`:
the likely sections (the newest project of each event folder, the folders in the order the library
read gives them, never sorted by name; with no names, the longest project) plus the event-grouped
`parts` and ready `film` ops (`op` and `parts_op`); null once the film is chosen. The owner sets
the order in the `sequences` or `parts` of that op.
`chosen` lists the scenes that play a Final Cut project. Nothing is chosen until the owner sends
the `film` op (with `sequences`, `parts` or `patch`) or an agent groups or patches parts with
`film_parts` before the owner arranges or rules on scenes.

`GET /api/board/scene?project=&scene=` and `cut0://scene/<project>/<scene>` lay one scene's cut out
as ranges: `{project, scene, name, plays, film_in_s, duration_s, ranges, line}`, with `plays` one of
`pick`, `scenes`, `cut` or `nothing`. Each range of a Final Cut piece is one item of the newest
read, on any lane: `{scene_in_s, scene_out_s, film_in_s, kind, item, lane, connected_to, sequence,
sources, files}`, where `sequence` is its range on the project, and `sources` and `files` its
ranges on the media and on the files (the library's start timecode taken off). Compound, multicam
and synchronized clips whose referenced sequence is in the read are expanded recursively (up to
depth 8 with cycle detection, keeping active video and audio angles for multicam), mapping source
offsets onto the outer range and applying holds to every inner source and file. An unexpanded
compound or reference clip (absent contents, cycle or past depth 8) has `ref_kind` and is one range
of its length; a retimed item has `retimed` and its whole media range. A fixed range is
`{scene_in_s, scene_out_s, film_in_s, range}`. A range of held media reads as withheld for an agent.
