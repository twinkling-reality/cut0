# MCP server

cut0 is an MCP server over Streamable HTTP at `POST http://127.0.0.1:<port>/mcp`. The caller's
lane and scopes come from its bearer token. Replies are JSON only. A chat can also have the same over stdio,
through a program that stays when cut0 stops and starts again: [`cut0 mcp`](cli.md#mcp).

## Protocol revisions

- **2026-07-28** first: every request carries its version, client and capabilities in `_meta`,
  mirrored in the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers. There is no
  session and no `initialize`. `server/discover` lists the supported revisions.
- **2025-11-25** and earlier (2025-06-18, 2025-03-26): the client sends `initialize`, and every
  later request is answered statelessly in its revision.

The same tools are on the JSON API at `POST /api/tools/<name>`, with the same token. Write tools
(`propose`, `board_post`, `lane_checkpoint`, `export_fcpxml`, `ingest`, `relay`, `film_parts`)
refuse unknown fields with 422 (`code: "unknown-field"`), naming the unknown field and accepted
fields, and set `additionalProperties: false` in their MCP input schemas. The refusal names every
such field with the item it stands in (`branches[1].lable`), `mend` says in one line what to rename
or leave out and that nothing was written, and `ask` is the address that says how the field is
given: send the same call again whole, with that changed. JSON bodies on `/mcp` are capped at 1 MiB and 64 levels of nesting (JSON-RPC `-32700` when deeper).

The `instructions` in the answer to `initialize` and `server/discover` tell an agent to call
`lane_resume` first and `brief` for its project next, that it proposes and never edits the
owner's files, and what a refusal means, followed by what cut0 holds and how to reach it. They are under 4,096 characters, as
Claude Code [drops what comes after](https://code.claude.com/docs/en/mcp#for-mcp-server-authors), with what every chat
needs in the first half.

## Tools

| Tool | Scope | What it does |
| --- | --- | --- |
| `find` | read | Searches the project memory: words, several phrasings of one question, topics, or a `type` to list records (including `type: "fact"` / `"range_fact"` for unified range facts and FTS matching over stored range facts). With `project` and `phrasings` the footage is asked: a phrasing is one plain sentence with all of it ("quiet moments by the water with two people, not used yet"), read as in [Asking the footage](../explanation/media.md#asking-the-footage), and several are one thing said in several ways, of which a shot needs only one. `items` are the best shot of each clip that fits, best first (12 without `limit`), each with its seconds and `why`; where fewer than five fit, `near` holds up to five with only a part of it and `without`, what each lacks; `asked` says how each piece was understood (`read_as`), what was mended as a typing mistake (`typed`), what is not there (`not_there`), what could not be looked for and so narrows nothing (`could_not_use`), the small words that only chose the order (`order_only`), which piece left nothing where none fits (`emptied_by`), and the question taken apart (`pieces`), which can be changed and handed back in the field `pieces`. `records` are the story records. A `text` no record has every word of is asked of the footage as such a sentence. With the `type` of a story record `items` are those records and `shots` the three best shots. Every search of the footage says in `looked` how many clips and hours were looked through, how many are not read yet, and what was not searched, and where fewer than three shots were found, how many clips cannot be searched by picture and why; one that finds nothing, or nothing close, says in `next` the one step that could still find it. A list longer than `limit` says how many are not given (`more`, `line`). A search that covers what the owner has not shared says so in `line`, for example "What people say is not searched: the owner has not shared it for this film. The owner can share what people say in cut0: Settings, Permissions, "Spoken Words".": the same line whatever word was asked for, so an empty answer is never taken for "nobody says it". Asked for what they liked ("openings they liked", "an intro in Blender"), `loved` stands beside the rest: what they keep for all their films that fits, each with a line and its address, and `offered` where this film has asked them about it. |
| `read` | read | Reads one `cut0://` address. `asks_to_stay_out` comes first where the answer names a clip in which somebody asks that it stays out of the video: `clips`, each with the seconds it is said at (`asks`; the words only with `share.speech`; `perhaps: true` where only another guess of the recogniser has it, and the `line` says "may ask") and what the person said of it, and a `line` with what to do. `find` and `brief` have it too. `not_shared` says what was left out for a switch of the owner's ([below](#what-an-agent-never-receives)). |
| `brief` | read | The standing precedents for a scene and its topics, and what a lane needs to start on it: the shots the owner keeps (`kept_shots`: `clip`, `in_s`, `out_s`, `scene`, `what` it is as far as cut0's own reading says, his `text`, `from`, `liked_in` (the version of a part he liked it in, or the cut that version is from, with the `part`), `broken_in`, the versions that lose it, of the newest of each part and those the film plays, and `in_film`, whether the film holds it as it plays now) and the parts he locked (`locked_parts`: `scene`, `version`, `shots`, `text`, `changed_in`, `in_film`), each with a `line`, this part's own first; `not_to_touch`, the stretches of a cut they said not to touch (`cut`, `at`, `parts`, `shots`, `text`, `line`), where there are any; open decisions, versions (each with the owner's own `verdict`: `status`, `text`, `at`, `turned_down: true` for `reject` or `cut`, and `changed_since` when the version plays something else since; null when the owner gave none), compact continuity issue counts (`continuity`, filtered for holds and class P), verified range facts (`verified_facts`), open owner notes (`open_notes`), `open_asks`, the owner's open questions this lane should answer (`id`, `text`, `scene`, `branch`, `for`: `you`, `your role`, `your part`, `the film`, or `anyone` when no agent is on that part, `shot_back` when he wants a shot put back, and `line`, with how to answer), the film's scenes, the lane's work when it was given a scene or a thread, and `heard` when the owner typed messages in the agent chats this lane has not read: `count`, `newest`, `last_look`, `uri`, `line`, never the words, and nothing for a run's token or one capped to class D. |
| `board_inbox` | read | The owner's answers, verdicts (on the lane's claims, and on the versions it made: `branch`, `label`, `scene`, `verdict`, `note`, with `verdict: null` when the owner took one back, and `changed_since` when the version plays something else since), what a version it made breaks of what the owner keeps (`keep_broken`: `branch`, `broken`, `locked`, `line`), the owner's asks (`agent_ask`, with `shot_back` when he wants a shot put back: `clip`, `in_s`, `out_s`, `stood`, `lost_in.after_shot`, `why`, `line`), rulings, and `version_hold` responses (`hold_answer`, `hold_lift`, `hold_decline`, delivered to both the holding lane and branch author) since a cursor. A ruling or hold response of class P says only that the owner ruled, until the owner shares class P. Event numbers and record ids are not secret: what is withheld is a private ruling's content. After an older backup was put back, a cursor from before is no place in the log: the first read says so in `line` and begins at the lane's last checkpoint. |
| `lane_resume` | read | `project` (the film you ask about, else the one the lane is on) and `model`, both optional. The lane's work (role, title, team goal and project, as minted), its last checkpoint, its posts, and what the owner said (including `version_hold` responses) since its cursor, and `keeps`: how many shots the owner keeps and parts he locked in the lane's film, or in its part; and `heard` and `open_asks` as in `brief`, for the lane's film. An ask that names an editing technique or a place also has `techniques` (with what each means), `points_at` (the shot and its clip), `there_now` and `means`, the same in a sentence. |
| `frame_lookup` | read | Finds the clip, source time and frame a picture shows, how sure, and where the film uses it. |
| `preview` | read | Makes a short MP4 for the owner; the agent gets its id and what it does not show. |
| `lay_shots` | read | The first cut from a `story` in words, one line for each shot ([what a line can say](../how-to/cut-by-cut.md#the-shots-in-words)): gives `lists` (each `part`, `frames` and its `text`, a [list of shots](list-of-shots.md)), `could_not` and `chose`, and `leans` where shots are as short or as long as the person asked again and again not to have them (no fault, nothing is laid by it). Clips are named by asset id, in the story and in the lists, where the column `file` is empty. With `lists` as it gave them it changes only what the story names; also as somebody says it who has seen the film (`Monday V5: half as long`, `film at most 4:20`: [Change a cut](change-a-cut.md)); the list of one part is enough to change a shot in it, and a part where nothing is new says `as_it_was`. With `cut_list: true` the whole film comes as `export_fcpxml` takes it; `not_in_cut_list` says what that has no word for: a shot at another speed plays at full speed there, as long as its place is, and none goes to black. At most 500 lines and three hours of film at once: a longer one goes part by part. It writes nothing: `cut0 kit lay` does the same in the film's folder. |
| `show_footage` | read | Shows the person clips of their footage in the chat, where they play: `clips` (each `asset`, `in`, `out`, `why` and a `name` the person knows it by), a `version` of the film (what changed in it) or a `question` the search answers. See [Footage in a chat](#footage-in-a-chat). |
| `open_shown` | read | For the view of `show_footage` alone. It is listed only to a client that shows views, which keeps it from the model. |
| `look_at_frames` | read | Small still pictures of a range of one clip, for the agent's own eyes, once the owner allows it for the film. See [Frames for an agent](#frames-for-an-agent). |
| `propose` | propose | Adds claims (including `scene.role`, `scene.line`, and `scene.planned_after` claims on `cut0://scene/<project>/<scene>` or `{"scene": "<id or key>"}`), optional film `premise` (when not owner-locked), story records (decisions with optional `planned_after` and `options[].branch`/`version`, branches with optional 1 to 8 word `direction`, `why`, `planned_after`, `methods`/`concepts`, `answers_notes`, `reference`, per-range `role`/`concepts`/`answers_notes`/`reference`, version metadata `date`, `verdict`, `export` (export id `x<n>`, asset id, or plain label; raw file paths are class N owner-only), and version state `state`/`built_s`/`row`/`held`/`held_options`/`planned_s`, live `version_states` updates including `date`/`verdict`/`export`/`held_options` on branches the lane authored without overwriting owner-verified verdicts, steps with optional exact rational `film_range: {in, out}`), open-vocabulary `facts` / `range_facts` (`{asset, from_s, to_s, kind, label?, value?, raw?, analyzer?, analyzer_version?, run?, confidence?, note?, class?}`) and `fact_checks` (`{fact, verdict: "confirmed" \| "rejected" \| "unverified", note?}`), scene changes for the owner to answer (including `add` with `planned_after` and action `planned_after`), threads (with optional `kind`: `"song"`, `"clip sound"`, `"voice"`, `"look"`), `prior_routes`, `stories` (two or three ways to tell the film, or `{on, says}`, an answer to what the person changed in one: [Several ways to tell a film](../explanation/stories.md)), and `withdraw` (questions of the lane's own, taken back). They land together or not at all. |
| `film_parts` | propose | Groups Final Cut projects from the newest library read into ordered scenes (`parts`) with optional `premise`, `current` (a sequence asset id or `null` with `name` and optional `planned_after` for an unbuilt part), version branches (`versions`, optional `label`, `direction`, `why`, `methods`/`concepts`, `answers_notes`, `reference`, `date`, `verdict`, `export`, `state`, `built_s`, `row`, `held`, `held_options`, `duration_s`, `planned_s`, and `"not built"` versions without `sequence`), optional scene `role` and `line` claims, and optional `prior_routes`; or incrementally updates them with `patch` (mutually exclusive with `parts`, `replace` and `prior_routes`, 1 to 50 ops: `upsert_part`, `add_version`, `set_current`, `reorder_parts`, each strictly validated with `additionalProperties: false` and `unknown-field` 422 refusals) without wiping untouched parts. Refused (409) once the owner has chosen the film (not counting auto-imported arrangements marked `imported: true`, and unlocked when owner-signed setting `agent.film_parts` is `true`), written any owner scene event, or attached an owner pick, note, ruling, verdict (including branch verdicts), words, thread, version state, or prior route to the scenes, and refused (403) for scene- or thread-scoped lanes. |
| `listen` | propose | Asks to measure the sound of a public video page while it plays, given the page and a length; it runs once the owner says yes, and gives numbers only. See [Listen](listen.md). |
| `deliver` | export | For watching: asks for the film as one movie file (`action: "make"`) and how it stands (`"status"`), by `project` ([Make the film file](../how-to/film-file.md)). One is made at a time for each film, and nothing new while nothing changed. `status: "waits"` with `problems` when a part is missing, out of date or held: it settles nothing, and the loudness, the limit, the folder and the phone copy are the person's (403). A lane given one scene or thread cannot make it. In a film no part of which was exported, cut0 makes the parts from their clips, with cuts and their own sound (`from_clips`, and `not_in_it` for a song it left out). The person downloads the file on the board, under "Movie". Its answers hold no path and no file name. `export_fcpxml` is the file for the editor. |
| `board_post` | post | Posts a preview, comparison, decision, recipe or document to the owner's board (accepts optional `answers_asks` and `model` provenance). A decision is answered with `said_before`, what they answered to a question like it, and `turned_down`, up to three of their noes to something like it. With `detail.learned` (`name`, one plain `line`, `clip` or `version`, `from_s`, `to_s`, at most 10 s) it keeps a word the chat explained for the owner: it plays in Learned, and one press there takes it out. |
| `lane_checkpoint` | post | Saves where the lane is, including optional `project` and `scene` (`id`, `key`, or `null` to clear) to report which part of the film the lane is actively working on (validated against live project scenes without widening a scoped lane's write permissions). |
| `export_fcpxml` | export | Writes ranges or a multi-lane `cut_list` (`{spine: [clip (with optional audioStart, audioDuration, volume_db, volume_keyframes)|gap|transition], connected?: [lane -16..-1 or 1..16 with at_s, role, volume_db, volume_keyframes, fade_in_s/fade_out_s], markers?: [{at_s, value, kind?}]}`) in order as an FCPXML 1.14 file. A clip there may carry `framing`, `transform` and `crop`; the answer's `framing` says what shows of it and `not_carried` what the file or Final Cut Pro does not take ([How a clip sits in the frame](../explanation/final-cut-pro.md#how-a-clip-sits-in-the-frame)). `version: "b12"` names the version the file is of: alone, in place of ranges, it writes what that version plays. `rate` is the frame rate of the file: with none the version's own, else the film's, else the one most of the clips have ([FCPXML export](../explanation/final-cut-pro.md#fcpxml-export)). The file then stands with that version on the board, the version's `export` names it, and `#/x/<id>` opens it there. With no `version`, cut0 ties the file to the version with the same ranges, the lane's own and the newest first, and the answer says which, or that it is of none. A version that plays other ranges than those given is refused. Optional `answers_notes: [noteId, ...]` answers open owner notes. `dry_run: true` checks everything and writes nothing. An export that breaks a standing no is refused, naming the no by id; a run's exports past its agreed versions are refused, and so is one that plays what a version the run made already plays. A field it does not know, at the top, on a range, or inside `cut_list`, is refused (422, code `unknown-field`), never ignored: a range is a claim id, an observation id, a range address or `{"asset", "in", "out"}`, with `audioStart` and `audioDuration` for a split edit. With `base` (a timeline the owner gave), writes over it: `ranges` as a version, or `edits` of the items of its listing with that listing's `base_version`; `base` alone lists its items. Items of media held wholly, and all inside or connected to them, are kept as they are. Over a base, at most 2,000 edits or ranges a call. |
| `ingest` | ingest | Ingests a folder, queues failed jobs again (`retry_failed`: `true` for those whose cause is put right, `"all"`, or one cause), or runs a non-destructive single-layer re-analysis (`layer`: `"vision"`, `"faces"`, `"motion"`, `"loudness"`, `"sound"`, `"speech"`, `"music"`, `"meta"`, `"prints"`, `"shots"`, `"marks"`, `"follow"`, `"segment"`, `"vlm"` with `pass`: `"clip"` or `"moment"`, optional `assets` and `downstream`) while preserving all earlier runs for comparison. The lead's. |
| `relay` | relay; for `verdicts` also `propose`, in a chat the owner connected | Relays the owner's words from a chat, labelled relayed (accepts optional `model` provenance for relayed answers and rulings). A verdict with `t`, a time on the clock of a sent film, is placed on its shot and answered in `say_back`; `against` holds what they said before that a new note goes against, and a rule of theirs they now went against twice. `ask`, once something came back often enough, or when they said a thing once that is [meant for more than the moment](../how-to/notes-from-chat.md#when-you-say-how-you-always-want-it): the question to ask them, with the id of the suggestion. Their answer is a verdict with `suggestion` (that id) and `text` (what they said, letter for letter) alone: `"rule"` for a plain yes, "this film" or "every film", which makes it a rule of this film as passed on, or `"no"`. "Every film" also puts it before them in cut0, as only their own press makes it wider. Refused where cut0 hears the chat and the words are not in it, and where the id is not one this agent was told of. `"lock"` with a stretch keeps it whole as it is, and a `"reversal"` at a time in it, or within two seconds of it, lets go of it: with `"lets_go": "sound"` of its sound at that place alone ([notes from your phone](../how-to/notes-from-chat.md)). With `clip`, one in which somebody asks that it stays out of the video, `"yes"` says that it may be used and `"no"` that it stays out. With `story`, what they said of a way to tell the film: `{choose: <story>}`, or `{story, change: {do, happening, at?, for?}}`; from a chat the owner connected too. The lead's. |

`find`, `brief`, `propose` and `board_post` take `scene` (a scene's id or key from
`cut0://story/<project>`) and `topics`, and return the owner's standing precedents for them in
`standing`: his noes and locked rules first, then those of the scene and the topics, of the film, and
those lifted from other works. `standing_left_out` (`count`, `uri`, `line`) is there when more reach the
work than the 40 one answer lists: read them at its `uri`. A no or a locked rule is never left out. A `part` from before scenes is refused with the fix to send `scene`. A scene whose name
is class P is found by that name only by a lane that may read class P; to any other, the name is no
scene's.

### Footage in a chat

`show_footage` is for the person, in place of a contact sheet. It answers at once with an id, the
ranges and reasons the agent sent, counts, and one address on this Mac. No picture, sound or spoken word
is in the answer, in any field, whatever the owner shares. At most 40 clips are taken, each up
to 60 seconds, and 8 are shown; the rest are in cut0. A clip cut0 does not have is named with the command that brings it
in, and a held one is left out and counted.

A client that declares the `io.modelcontextprotocol/ui` extension with `text/html;profile=mcp-app`
gets a view with it, at `ui://cut0/shown`. The view asks `open_shown` for a ticket, trades it at cut0 on this
Mac, and plays the clips from there, one at a time, with the words spoken and the loud moments
beside each. This needs the owner's setting `chat.pictures`. With it off, or where the client lets
nothing load from this Mac, the view says so in one line and gives the address.

Any other client, Claude Code in a terminal for one, gets plain lines to pass on: each clip's
reason, name, times and loud moments, then the address. It opens the same clips on the board, in the
browser the owner is signed in with. The name is the owner's where the agent may read it, else the `name`
the agent gave.

### Frames for an agent

`look_at_frames` is for the agent. It takes `project`, `asset`, `in` and `out`, and `count` (6 when left
out) or `every` (seconds). The answer is one text block of JSON, then for each picture a line with its time and the picture:
a JPEG, 480 pixels on its longer side. `at_s` is the time of the very frame shown, counted from the
start of the clip. The JSON also holds `loud`, `words` (only with `share.speech`), `could_be` as below and how many pictures have
gone today. There is no `structuredContent`, so that no client drops the pictures, and the JSON API does not
give them.

It is off until the owner turns on `share.frames` for the film. The owner's `share.frames_call` (12)
and `share.frames_day` (120) limit it. A run of cut0's own never gets pictures.

### Clips and version files by name in `propose`

An agent often has a clip's file name, or a version file of its own, and no id. `propose` and
`propose_many` take them, and answer with the ids:

- **`file`** in place of `asset` (or the file name as `asset`): in the `ranges` and `song` of
  `branches`, in `claims`, `range_facts`, and the media, song and `about` of `decisions`. It is the
  whole file name, in capitals or not, with its ending or without; a path works too, and tells two
  files of one name apart. The start of a name matches nothing. When no clip has the whole name, it is the
  clip that has it with another ending (`gate.mov` for a clip cut0 holds as `gate.mp4`): exactly one of that
  kind may, and the range given has to lie in it. The answer marks it `other_ending`.
- **`version_file`** in place of `ranges` in `branches`: the name of a version file in a
  [followed folder](../how-to/work-folders.md), or its path inside the folder. The version plays what
  the file says, and goes on following it. A file cut0 has as a version already is not added once more.

`named` in the answer lists each with its place in the call: `{at, asset, other_ending?}`, or `{at, ranges, version?, other_ending?}`,
where `other_ending` is `true`, or the numbers of the file's shots it holds for.
No name is kept in a record. A clip that the owner holds back or that is of another film is answered
(404) word for word as one that is not there, and no name is repeated. Where several clips have the name,
their ids are listed.

### Scenes, threads, version states and prior routes in `propose`

- `scenes`: changes to the film's scenes, each `{"action", ..., "reason"}` with the fields the
  owner's `scene` op takes (see [Owner actions](owner-actions.md#scene-changes)) and the reason in
  up to 2000 characters. Each is kept as a proposal `sp<n>` and changes nothing until the owner
  answers it. Its reason is hidden from other lanes until the owner answers or looks.
- `threads`: threads across scenes, each `{"action", ...}` as the owner's `thread` op takes it
  (see [Owner actions](owner-actions.md#threads)), including optional `kind` (`"song"`,
  `"clip sound"`, `"voice"`, `"look"`). A lane changes only the threads it made.
- `decisions`: `about` names the shot the question is about, or up to four, as ranges
  (`[{"asset", "in", "out"}]`). An option plays its `media`, or its `song` (`{"asset", "song_in",
  "film_in", "at"}`) under what the question is about; `at` is the second of those pictures where the
  song starts (see [What a question plays](story.md#what-a-question-plays)).
- `version_states`: live updates to a version branch's `state`, `built_s`, `row`, `held`,
  `held_options`, or `held_about` (`{"branch", "state"?, "built_s"?, "row"?, "held"?, "held_options"?,
  "held_about"?, "why"?, "class"?}`, `null` clears a field). `why` gives the reason of a version that was
  saved without one, once; a version that has a reason keeps it (409). The reason is as private as its
  version: class P is refused on one that is open. `held_options` takes 2 to 12 options (`{id, label,
  note?, recommended?, branch?, media?, song?}`), `held_about` the shots the question is about; both
  require an active `held`, and a new `held` without them leaves the old ones behind. A lane updates only branches it authored, within its
  work scope, and never overwrites or clears a `version_state` set by the owner (403/409). After
  the owner runs `hold_answer` or `hold_lift`, the branch remains editable by the authoring lane.
- `prior_routes`: earlier whole-film routes (`add`, `update`, `end`), as the owner's `prior_route`
  op takes them (see [Owner actions](owner-actions.md#prior-routes)). A lane updates or ends only
  the prior routes it made (403).
- `withdraw`: questions the lane asked that nobody needs to answer any more (`{"question", "why"}`,
  the question by its id: `"d12"`, or `"p7"` for one on the board). It stops waiting for the owner and
  reads as `status: "withdrawn"` with `withdrawn: {time, why}`. The log keeps it, and nothing is learned
  from it. A part of the film that only it had made goes with it. Asked again (a decision with the same
  `choice`, or the same post), it waits again, in the same part. Refused with nothing written: another
  lane's question (403), one the owner has answered, also in a chat, and one taken back already (409).

A lane given a scene or a thread (when its token was minted, or its run started) reads the whole
film, and writes only inside that work. Every tool and route is a read or a write, and cut0 works
out where each write lands before it runs: from what the write does and from every record its
arguments name, at any depth, by the record's own project and scene, never by what an argument
says of itself. A write lands inside the work when it is in the work's project and every scene it
reaches is a scene of the work: its versions, decisions and steps, a version's answer to a
decision, its thread spans, its scene changes, the scene a post names, the scene a relayed
precedent stands on (one is named), the version a preview shows, a preview a post carries, and any
version, decision, step, thread, scene, preview, post or precedent it names. A write cut0 cannot
place is refused, and so is one that is no project's: a relayed identity, outlet or arc, a concept,
a backup. A lane with work mints only lanes whose work is inside its own (the same project, and a
scene or a thread of it), revokes only those, and a lane it mints works inside it too. Its own
checkpoint is its own, in no project. An export names ranges, never a version or a scene, so a lane
may export any ranges of its project. One outside is refused with 403 and the fix. A lane never
widens the thread it works on; the owner's own scene changes move a lane's work with the material:
after a split the lane works both halves, and after a merge with another scene it works the merged
scene, which the story shows as who works where. A version or a decision then names its `scene`. With no scene named,
`find`, `brief`, `propose` and `board_post` give the standing precedents of the lane's work, and
`brief` lists the versions and open decisions of its scenes and of the scenes a change ended whose
material they now hold. A later mint without a scene or a thread ends the work.

`tools/list` shows a token only the tools its scopes allow. The tools of the read scope carry
`readOnlyHint`. Every chat pays for the list at every start, so it is kept short, under 8,000 tokens
with the start text: what each tool is for, its fields, and the ones that are needed. The whole text
of a tool is at `cut0://ask/<tool>`, and the exact shape of a field that holds more than a word at
`cut0://ask/<tool>/<field>`, such as `cut0://ask/propose/branches`. A refused call says which field to fix and how; a 429 means the lane's budget for
the minute or hour is spent.

### What a version breaks, told without asking

A version without a reason is kept, and the answer asks for the reason: after `film_parts` made one with
no `why`, and after `version_states` marks one as `done`, the `line` ends with the versions that lack one
and the form to send, with the first of them as the example:

```
b41 gives no reason. Say it with propose, in this form: {"project":"harbour","version_states":[{"branch":"b41","why":"<why this version: what it does that b38 does not>"}]}.
```

What stands between `<` and `>` is yours to replace; the form sent back as it is counts as no reason.
A version file is asked for in the same way, as part of [the check of a saved
version](../how-to/agents-hear-by-themselves.md).

Each version a `propose` makes or changes (`branches`, `version_states`) is measured against the
owner's standing checks that reach the work, and the reply carries `measured` (per version:
`version`, `state`, `rule_count`, `breaks`) and, when one is broken, `warnings`: one per rule a
version breaks, with `version`, `check`, `measure`, `level`, `says`, `breaks`, `shots`, `line`,
`severity: "advisory"`, `blocking: false`. Nothing is refused for it. A version no rule reaches adds
nothing to the reply. `counted`: who and what stands out in it, at most two of `{ version, text }`, only
counts ([what](../how-to/agents-hear-by-themselves.md#claude-code)); not there when nothing does. `brief` with a `scene` carries `newest_version`: the newest version of that
part, whether it was `measured`, its `rule_count`, `breaks` and `broke` (each rule it broke, by
`check`, `measure`, `says`, `breaks`), and its `cut0://history` address. Those are of what the version
plays now. When the owner picked it and its file was saved again since, the film still plays the shots
that were picked, and `as_picked` says what those break (`rule_count`, `breaks`, `broke`,
`changed_since`, `line`). Versions that come in by
other paths (a work folder, a Final Cut library read) are measured as they arrive.

A lane suggests a rule with `check_proposals` in `propose`: the `measure` with its numbers, and what it
rests on, his own words (`quote`, with `said`, where he said them), what he did (`acts`, 3 to 50 ids from
`cut0://acts/<project>`), or both. Every act must be his, on that film, and still stand; cut0 does not
judge whether they point where the lane says. For a length (`shot.length`) the suggestion says how long
the shots he kept and asked back are (`lengths`), to him and to agents; a number outside them needs a
`why` that says where it comes from (422 without one). He decides. One he dropped is refused again (422) with
the same condition, from the same words, or from the same acts: the same measure, whatever the words
and numbers, with fewer than three acts that no earlier suggestion of that measure named.

`word.cut` (no number) holds a version to no cut inside a spoken word. It rests on what people say, so where
the owner does not share speech with agents (`share.speech`) the rule itself is told and what it found is not:
every read says it was left out. A cut counts where cut0 knows the sound is cut there: in a version made in
cut0, where a version file gives `sound_in` and `sound_out`, or where an edit list gives its pictures a level (`level_db`), as the lists of `cut0 kit` do. A file that says only where its picture is cut is
not measured for it: it neither breaks the rule nor keeps it. Where it says so of some of its shots alone, and
wherever cut0 lacks a clip, a rule with no break is told with how much was read: `in_part`, "kept in 7 of 9 cuts, 2 not read".

A rule he gave an earlier film waits for his answer on a new one, and no agent of the new film hears what it says
until he keeps it. Kept, it is in `brief` with the others, with nothing of the film it came from. Until then it is one
of the suggested rules whose number `session_brief` gives, so that the agent can tell him that they wait.

## Addresses

An address, a name after its `?` or a tool that cut0 does not have is refused in one line: the one
most likely meant, everything the address takes, and, for a name another address takes, that address.
The addresses and their names are one table (`src/addresses.mjs`), which every reader checks against.

A long answer is kept to a budget for an agent: what is left out is counted under `<list>_left_out`
(in the story, `options_left_out`) with the address that has it. No answer to an address without
`?limit=` is longer than 30,000 characters, the smallest limit of the programs agents work in. The
rest of a list is at the same address with `more=<list>:<how many you have>`, as `<list>_left_out`
gives it: it goes on where the answer ended, and is cut the same way until there is no more. A search of
the footage gives its 12 best shots, a line each (about 4,000 characters): where the shot is, the part of
its description that fits, the people counted, and whether the film has it already. `?limit=` on footage, facts,
analyzers, continuity, problems, places, people-moments and a project gives that many entries whole. The owner's own reads are never cut.

`read` takes these `cut0://` addresses. The common ones are also MCP resource templates.

Wherever a `<version>` is asked for, a name does as well as an id: a whole cut by the name it was sent under (`cut-3`, or its file, `cut-3.mp4`),
an export by its name, or a version of a part by its label. A name that is of nothing, or of two versions, is answered with the versions there are.

| Address | What it holds |
| --- | --- |
| `cut0://projects` | The projects you hear of: yours, for a chat connected to one; every one, for a chat made for none. |
| `cut0://project/<id>` | A project: assets (the edits and sounds first when the list is cut short; `?limit=` for that many), ingest progress, exports, open decisions. `ingest.scans` lists each folder scan that failed, found nothing or could not read something: `{job, status, line}`, with no folder named. `ingest.failures` lists the jobs that failed, one entry a [cause](../how-to/ingest-footage.md#see-what-failed-and-why): `{why, steps, clips?, line, fix?, ready?}`, with no file named, and `ingest.again` the command that tries them again. `ingest.failed` counts them; they are not in `ingest.finished`. |
| `cut0://asset/<id>` | An asset: probe, observations, moments, claims. `shots`: the shots inside a clip that was edited before, `{count, each: [[in_s, out_s], ...]}`, exact to the frame; a stretch of it (`cut0://range/...`) gives those it touches. `on_the_picture`: what was put on it before it came here, and the words that stand in the scene, each `{what, put_on, where, box, in_s, out_s}`, for bars `picture`, the true rectangle in pixels; what the words say (`words`) only with `share.private`. An empty list says it was looked at and nothing is there. `copy` when it is another file of a recording cut0 already held ([The same clip in another file](../how-to/ingest-footage.md#the-same-clip-in-another-file)): `of`, `offset_s` (how much later it shows the same) and a `line`. `could_be`: what the clip could be used for next, at most three lines with their seconds and what each rests on, told from what was measured (it opens a scene, holds under words, is a breath between two loud parts, goes over the words of a clip of the film that was filmed near it). What the film plays already is left out, quiet and still are told against this footage, and the field is not there where nothing can be told. |
| `cut0://range/<asset>/<in>-<out>` | What was measured and claimed in a range of exact seconds: loudness, motion, held frames, sound, Vision, camera motion, shot framing, visual quality, moments, speech, claims, owner words, `could_be` for that range, and per-layer analyzer/version provenance. |
| `cut0://observation/<id>` | One observation with its full series. |
| `cut0://claim/<id>` | One claim with the owner's verdicts. |
| `cut0://post/<id>` | One post on the board. |
| `cut0://run/<id>`, `cut0://export/<id>` | One extractor run, one export. |
| `cut0://decision/<id>` | A decision put to the owner, its options and status. A ruling of class P reads as withheld, with its status, until the owner shares class P. |
| `cut0://precedent/<id>` | One precedent, with its scope, words and sources. |
| `cut0://precedents/<project>`, `cut0://precedents/<project>/<scene>` | The owner's precedents, live ones first, with how often each was pushed, followed, edited and overridden. |
| `cut0://story/<project>`, `cut0://story/<project>/<scene>` | The film as a tree of scenes, the threads across them, each scene's choices and versions, and who works where. Reasons are withheld until the owner picks or looks first. See [Story read](story.md). |
| `cut0://scene/<project>/<scene>` | One scene's cut laid out as ranges: each item with its time in the scene and the film, its media and file ranges, its lane and what it is connected to. See [Story read](story.md#the-first-cut). |
| `cut0://film/<project>` | The projects of the newest Final Cut read, and which cut0 suggests as the film's sections, with the owner's `film` op that would choose them. |
| `cut0://compare/<project>/<a>/<b>` | Exact A/B diff between any two refs in the project (a cut by its name, `cut-2`, branch `b<n>`, export `x<n>`, scene `sc<n>` or `film`, or sequence `a<hex>`): side summaries (blind-audition `why` gated, class P names withheld without `share.private`), exact rational and frame deltas (`duration_delta`, `clips_added`, `clips_removed`, `clips_reordered`, `clips_trimmed`), pacing (`shot_count`, `avg_shot_s`), `beat_alignment` and `loudness_delta_lu`. Bound to project and scene scope; any clip or boundary touching a held range appears only as an opaque withheld marker. `techniques.changes`: how the two differ in an editing technique, shot by shot, as a sentence (see [Techniques](techniques.md)). |
| `cut0://explain/<project>`, `cut0://explain/<project>/<version>` | Glass-box film explanation read (`?compare_to=&clip=`): film premise, ordered arc of parts with role/line, plain-English craft method definitions, blind-audition-safe `reason_status` (`stated`/`hidden`/`missing`), answered notes, owner verdicts, `changed_since_last` diff, and on-demand clip detail. Bound to project and scene scope; strictly enforces Class P, holds, and blind audition. |
| `cut0://footage/<project>` | One search over the shots. `q`: one plain sentence with all of it, read as in [Asking the footage](../explanation/media.md#asking-the-footage): what of it another parameter names already is taken from there. Each shot says `why`; `asked` how the sentence was understood; `near` what has only a part of it, where fewer than five fit; `asked.emptied_by`, where none fits, the piece that no clip has or without which some would fit, or one that macOS knows by its sound alone, such as rain (`only_heard`), with the clips it is perhaps heard in (`may_have_it`); `asked.order_only` the small words that chose the order alone; and `words` how many clips have each word that was left to look for (with the words that are common here when one has none). `people`: `none`, `one`, `two`, `more` by how many were counted in the pictures, one a second; `faces=true`. `time_of_day`: `morning` (from 5), `afternoon` (12), `evening` (17), `night` (21), by the camera's clock. `place`: a place the agent may know, from `cut0://places`. Clips with no description, in which nobody counted people, or whose words name somebody no one counted are in `counted_apart`, and `people=not_looked` and `people=unsure` list them. `looked` says how many clips and hours were looked through and how many are not read yet, with `visual_q` of how many the pictures were looked through, and where fewer than three shots were found, how many clips cannot be searched by picture and why; an answer that found nothing says in `next` the one step that could still find it. Together with the rest of this compound search across all time-ranged measured layers and stored range facts (`?view=ranges\|clips\|laughs\|takes\|angles\|retakes\|beats\|concepts\|people&seen=&not_seen=&person=&place=&sound=&camera_motion=&framing=&no_speech=&has_speech=&speech_q=&min_aesthetics=&max_aesthetics=&exclude_utility=&min_motion=&max_motion=&min_lufs=&max_lufs=&no_clipping=&has_stutter=&device=&day=&from=&to=&folder=&since=&in_film=&version=&concept=&analyzer=&analyzer_version=&min_duration_s=&max_duration_s=&window_s=&diff_camera=&sort=relevance\|opening\|aesthetics\|motion\|loudness\|duration\|time&limit=`). `folder`: only the clips of one folder, by the name of the folder that was added or of one inside it. `since`: only those read in since then, as a day, a day with a time, or how long ago (`90m`, `6h`, `2d`). `view=laughs`: the lines that end in a laugh, the cleanest first: `line` and `laugh` with their seconds, `sure` (how sure the sound was a laugh, of 1), `gap_s` between the two, `who` laughs where that can be told (the speaker, others) and `not known` where not, and `clean`, or in `not_clean` what speaks against it (the line may start before the clip does, somebody talks over the line or the laugh, the laugh comes late). A line is `doubtful` where hardly any speech is heard where it was written down: it may be wind, so it is never among the clean ones and stands last. `in_film_means` says what a clip is in or not in when an answer says `in_film`: the versions the film's parts play now, since when, how many newer ones are not picked, and in `not_picked.ask` what to add to hold the answer against the newest version of every part instead. A clip that is there in several files is in the film when any of them is. `version=<b>,<b>`: hold the answer against these versions or parts, as they are now, and not against the film as it plays; `line` says which. It goes with the lines that end in a laugh, with what several cameras filmed and, beside `in_film`, with every list (`in_film=false&version=<b>,<b>`: what those versions do not use). The laughs take `asset`, `device`, `day`, `from`, `to`, `in_film`, `folder`, `since`, `version`, `sort=time` and `limit`. Where the owner does not share what is said, the places and the seconds are given without the words, and `words` says by which switch. `find` gives the first three beside its answer when it is asked for laughing. `view=takes`, `view=angles` and `view=retakes` say what several cameras filmed together: see [Several cameras](#several-cameras). Enforces holds, Class N/P (`share.speech` and `share.private`), D-only token caps, and bound-token 404 isolation. |
| `cut0://happenings/<project>`, `cut0://happenings/<project>/<happening>` | The film as what happened in it: clips filmed in one go, worked out from when, where and how alike they are ([Happenings](../explanation/happenings.md)). Each with `when`, `title`, `what`, `who` (by how they look, or the name the person gave), `clips` (how many) and `best` (a clip and its seconds); `by` says who wrote the words, `looked_at: false` that nobody looked yet (`?not_looked_at=true` for those, `?day=` for one day). With a happening, each of its clips with what happens in it. Nothing that is held back, nor words written from it. |
| `cut0://stories/<project>`, `cut0://stories/<project>/<story>` | The ways to tell the film ([Several ways to tell a film](../explanation/stories.md)): each with `does`, `costs`, `state` (`offered`, `chosen`, `yours` for the person's own, `in the film` for that of the newest cut), its `moments` in order (`happening`, `job`, `feel` from -1 to 1, `why`, `technique`, `sets_up` or `answers`, `instead`), `measured` (what can be counted in the order), `changed` (what the person did), `asks` and `answered`. |
| `cut0://stories/<project>/how` | Read before `propose` with `stories`: what the person kept, turned down, asked for and ruled, by happening; what happened; what to ask of it; how stories are offered. The people stand in it by number (`P5`), and are written so in a story too. About 3,500 tokens for a film of 50 happenings. `cut0 kit stories .` gives the same. |
| `cut0://analyzers/<project>` | Inventory of every analyzer, tool, and version recorded on the project (`?asset=&layer=&extractor=&run_a=&run_b=&limit=`), preserved multi-run assets, and structured run-to-run diff (`added`, `removed`, `changed`, `numeric_deltas`) comparing `run_a` vs `run_b` (or automatic previous vs latest). Enforces holds and bound-token 404 isolation. |
| `cut0://facts/<project>` | Unified Range Fact Memory search (`?asset=&kind=&label=&q=&source=&checked=&from_s=&to_s=&analyzer=&version=&run=&include_history=&include_measured=&limit=`) over stored open-vocabulary `range_facts` and derived time-ranged measured facts (`vision_label`, `camera_motion`, `motion_level`, `motion_stutter`, `loudness_level`, `audio_clipping`, `visual_quality`, `shot_change`, `shot_framing`, `speech_silence`, `sound_event`, `face_appearance`, `moment`, `speech`, `music_section`, `music_mark`, `music_phrase`, `music_entry`, `music_ending`, and text-free `lyric_line` slots), each carrying `raw` numeric measurements and `analyzer: {name, tool, version, run}` provenance. Strictly enforces holds, Class P / `share.speech`, token class caps, and bound-token 404 isolation. |
| `cut0://speech/<project>` | Structured catalogue-wide speech search (`?q=&asset=&speaker=&takes=1&partly=1&limit=`) returning matching asset, exact word-level `[match_in_s, match_out_s]`, unnamed speaker turn (`speaker-1`, ...), and context snippet. `clear` on a match is how clear its line is said, `takes=1` what is said more than once: [How clear a line is said](../explanation/media.md#how-clear-a-line-is-said). `who` on a match has the `person_key` of the face that says it, with how close its lips follow the words (`moves_with`, 1 at the most), or why it is `not_known`; it is there where faces are looked for. A line that is in two files of one clip is listed once, the other file in its `also_in`. Strictly gated on `share.speech`, token class caps, holds, and bound-token 404 isolation. Without `share.speech` its `line` is "What people say is not searched: the owner has not shared it for this film.", and the answer is the same for every word. Its line says in how many clips what is said was searched, how many are not read yet and how many could not be read and why; of one asset, `words` has the `state` (`talk`, `nobody`, `unclear`, `no_sound`, `not_read`, `failed`, `no_file`), as `cut0://asset` and `cut0://range` have. `doubtful` on a match says why it may be wind or water. `partly=1` lists the clips of which probably not all was read, each with why |
| `cut0://notes/<project>`, `cut0://notes/<project>/<scene>` | Time-anchored owner notes (`?status=open\|answered\|all`) grouped per part with canonical whole-film `pin`, `answered_by` / `latest_answer` linkage, and owner verify/reopen state. Strictly enforces Class P, token class caps, holds, scene scope, and bound-token 404 isolation. |
| `cut0://continuity/<project>`, `cut0://continuity/<project>/<scene>` | Local craft and continuity checks over a project, scene subtree, or specific version (`?version=<ref>&loudness_lu=<n>`, default `8` LU): `duplicate_footage` (with `clip_used_twice` alias parity; a version is held against the parts of the film it was made for: the newest whole film it stands in, else the film as it stood when it was saved), `flash_frames`, `shot_ends` (a piece with a few frames of another shot of its clip, with the in and out to use instead; `shots_unread`: clips not read for it yet), `gaps`, `loudness_jumps` / `join_level_jump`, `adjacent_same_moment`, `weak_drop_pick`, `song_fade_cut`, `song_mid_phrase_cut`, `clipped_before_payoff`, `camera_clash` (recognizing J/L-cut split-edit bridges), `placeholder_done`, `mid_word_cut` (`voice: true`: a voice, no word of it understood), `unducked_music`, opt-in `outside_group_face` (only when `vision.faces: true`), structured `song_joins[]`, unified `findings[]` with whole-film `pin` on every finding, and `beat_sync`. Bound to project and scene scope; issues touching held ranges are omitted, class P scene names are withheld without `share.private`, and speech-based checks require `share.speech` and a token allowed to read class P. |
| `cut0://moments/<project>` | Action-peak moments ranked by climax score plus verified range facts (`?from=&to=&max_s=&in_film=&sort=&limit=`). Strictly filters held assets, partial holds, and `fcp.file` alias holds. A moment never runs over the end of a shot inside a clip that was edited before. |
| `cut0://seconds/<project>/<clip>` | The seconds of one clip. `take`: the few pieces one would take for a place of `long` seconds (3 where nothing is said, `most` of them, 3), each with `why`, what it has that the others have not, or, where nothing happens in it alone, what it has most of (`only_here`), what speaks against it (`but`), the second at which it is strongest and how sure its reason is. The first is no surer to be the wanted one than the others: look at each. `learned` says what the seconds taken in this film so far have more of than the rest of their clips, which the order follows. `happens`: what happens in it when, each with what it was measured from: who comes in and goes out, when the camera starts and settles, where a movement begins, is strongest and is over, who looks at the camera, sounds, where somebody begins and ends to speak, a laugh and what came just before it (the surest 24; `limit=` for more of it, up to 1,000). `after=` and `before=`: the seconds at which the film plays the same clip right before and right after this place. No piece runs over a cut inside the clip or into seconds that are held back, and those the film has already come last. `right_to` says how near its times are: about 0.2 s for a clip that was followed (see [Media analysis](../explanation/media.md#what-happens-when-in-a-clip)), half a second for any other, with what to ask for to have it closer. `shows` and what stands instead of "something moves" is what a model on this Mac said happens in it, once it was asked (`what_moves` has the call). About 700 to 1,000 tokens |
| `cut0://resolve/<project>/<ref>` | Resolves a timecode (`?t=<seconds or HH:MM:SS:FF>`) on a sequence, branch, export, scene, or `film` to the exact clip, source range, project row, scene, and version. |
| `cut0://references/<project>` | Measured editing metrics for reference videos in the project (`?asset=&version=`): shot lengths, beat-cut share, song-change style, opening/ending profiles, and numeric comparison against `version`. |
| `cut0://problems/<project>/<version>` | What is wrong with a version of a part (`b12`), or with a whole cut that was sent (by its name, `cut-2`), in one list: what to put right first, then by time, each with its `source` (cut, movie, edit table, owner rule, kept shot, locked part, owner note, reference, taste); of a whole cut also what they asked for that the cut before it had and it has not (`asked_for_and_undone`), where no reply says why. `checked` says which of them ran, and `line` names those that did not, with why: `spoken words` is whether every cut inside a spoken word would be found, which needs what people say to be shared and to be known where the sound of a shot is cut. Such a cut stands in the list with no rule of the owner's too, as does one that takes away the beginning or the end of a spoken line (`line_cut`), and neither has to be put right first. `?limit=` gives that many. Of a cut each problem has its time in the film and its `part`, `parts` says which version plays in each, footage seen twice is looked for across the parts, what the owner said and nobody answered is there, `measured` has what is no fault (its shape, and footage seen twice where no rule forbids it), and `changed` is the address of what is new since the cut before. `as_before` says how many shots are as they were in that cut, measured on the two movies, which are new, another or gone, and a finding in one of those has `new: true` ([the proof](change-a-cut.md#the-proof)). |
| `cut0://critic/<project>/<version>` | Critic review of a version against craft checks (including `song_mid_phrase_cut`, `join_level_jump`, `clipped_before_payoff`, `clip_used_twice` parity, opt-in `outside_group_face`, and advisory `unanswered_owner_note`) and measured project references (`?reference=`), returning `verdict` (`"pass"` or `"hold"`), blocking/advisory counts, findings with canonical whole-film `pin`, `song_joins[]`, and hold reason. |
| `cut0://faces/<project>` | Opt-in local unnamed face clusters (`?version=&end_s=`) for checking whether everyone appears in a version and who is held at the end (disabled unless project setting `vision.faces` is `true`). Everyone is who comes back in the footage (`total_people`); who is only seen in passing carries `passing: true`. `?clip=<clip>` (its id or file name, up to 8 of them, `&at_s=` for a second of one) asks who is in a clip and where else they are, and `?person=<person>` the same of somebody known: for each of `people`, the clips that are `sure`, those that are only `likely` (look at them first), for each whether the film plays it with them in it (`in_film`, the unused first), and a plain `line`. `counted_as`: a clip counted as somebody else who may be the same person. A clip or person in other reads carries `likely: true` or `only_likely_s` the same way; what is not said to be likely is sure. |
| `cut0://song-maps/<project>`, `cut0://song-maps/<project>/<song>` | Of each song: its tempo, bars and beats, its sections with how loud each is, where it is at its `biggest`, its lifts, drops and stops, the ends of its phrases and where a voice comes in; and how it goes over the end of each part. While cut0 is still listening to a song, `still_to_hear` names it and `line` says to read again; `not_heard` names those it did not listen to, with `why` at the song. What is empty there is not known yet. Of a song held in part, nothing of the held seconds is told. |
| `cut0://so-far/<project>` | One page on where the film stands, for a chat that did not make it so far, as `text`: the newest cut and what was said of it, what was left unfinished, what has to stay, what was tried and decided, and what comes next. See [where the film stands](../how-to/agents-hear-by-themselves.md#where-the-film-stands) |
| `cut0://so-far/<project>/said`, `/shots`, `/tried`, `/decided`, `/left` | All of one kind of it, as `text` in lines, at most about 6,500 letters: `?cut=<name>` with said, `?part=<name>` with shots, `?about=<words>` with decided |
| `cut0://repeats/<project>` | Every moment that is seen more than once in the film as it is now: in the newest cut that was sent, with a part that was made again since as its newest version has it, or, where none was sent, in each part as it stands. `read` says which cut and which versions that was, `not_read` how many shots nothing can be said of (cut0 lacks their clip, or it is held back). `status` is `fail` where a rule of the owner's is broken, `pass` where one stands and is kept, `measured` where none stands, and `not_measured`, with `ok` null, where nothing could be read: that is no pass |
| `cut0://film-shape/<project>`, `cut0://film-shape/<project>/<cut>` | The shape of a cut that was sent, the newest where none is named: `said` first, three lines of it, then where it builds, rests, turns and is highest against the song, each with its numbers; the longest stretches with nothing new; what is seen twice or comes back; and what it sets up and pays off. See [The shape of a film](film-shape.md). |
| `cut0://fits/<project>`, `cut0://fits/<project>/<cut>` | What fits a place in a cut, the newest where none is named: `?after=<shot>`, `?before=` or `?instead_of=`, with `need=` (what is wanted there, in words), `long_s=`, `most=` and `without=`. `line` first, then the best pieces of all the footage, each with its exact seconds, `why`, and what speaks against it; `or` has other seconds of the same clip with what only those have, and `seconds_rest_on` what the seconds taken in this film have more of; `fits_well` is false where nothing does. See [What fits here](what-fits.md). |
| `cut0://presence/<project>`, `cut0://presence/<project>/<version>` | How many seconds each person, place and thing is in the film, each part, each version and the footage not used (optional `?scene=&version=`). With a version: that version alone, also one that is only a list of shots, and a whole cut by its name (`cut-3`), with `least`: everybody by how long one sees them, the least first, and a `line` that says who is seen least, who is nearly level with them, and what it rests on (faces, what was noted of a clip); where that cannot be known it says so, and what would let cut0 know. `before`: what changed beside the version it was made from or the one before it, in plain `lines` ("Person 1 is in 41 s, 12 s less."); `nobody_at_end_s`; and `spoken`: how often a named person or a thing is said in what it uses, only where the owner shares what people say, else `spoken_left_out` says that it was left out. Who is only seen in passing stands after the others with `passing: true`; `clips_to_read` is how many clips are still to be read for who is in them. A person is a number until the owner names them, and a name is private unless the owner shares private records. The number stays with that person when more footage comes in, so a note may say it. Enforces holds, Class P/N, token class caps, scene scope, and bound-token isolation. |
| `cut0://assemble/<project>/<song>` | Deterministic beat-locked rough-cut assembly, of which no piece, nor its sound, runs over the end of a shot inside its clip (`shots_unread`: how many of its clips are not read for that yet) (`?from=&to=&reference=&max_s=&in_film=&target_shot_s=&start_s=&end_s=&limit=&speech_aware=&split_edits=&split_s=&duck_music=&duck_db=`) pairing ranked climax moments to song beats, `music.phrase`, `music.entry`, `music.ending`, marks, and verified `payoff`/`dead_range` range facts with speech-pause cutting, J/L-cut split edits, and dialogue music ducking (respecting `share.speech`, token class caps, and holds), emitting a `cut_list` ready for `export_fcpxml`. |
| `cut0://checks/<project>` | The owner's checks: measurable rules run on proposals of ranges and on exports. |
| `cut0://heard/<project>` | What the owner typed in followed agent chats, kept only where the owner turned heard on: each record's `id`, `time`, `about` (the version it is guessed to be about, `guess: false` once the owner said) and `text`, newest first. Unconfirmed words, not rules. One the owner dropped shows as `withheld`; so does every one to a token capped to class D. Refused (403) to a run's token and to a lane whose work is in another film. Reading it marks what is there as read by the lane, and `brief` and `lane_resume` say how many came after. A check proposal or a relayed precedent naming one with `heard` has its quote checked (`quote_verified`). |
| `cut0://taste/<project>[/<version>]` | What the owner's taste checks that reach the work find in a version (`standing: true`, with `check` and `level`), and what lanes' open check proposals would find (`standing: false`, with `proposal`). Each warning: `rule`, `at_s`, `time`, `sentence`, `shot_index`, `detail`, `severity`, `measure`, `condition`. Advisory, never blocking; empty with no check and no proposal. |
| `cut0://acts/<project>[?kind=&before=&limit=]` | What the owner did on the film, newest first, 20 at a time (at most 50; `next` is the address of the page before): `kept_shot`, `asked_back`, `locked_part`, `picked`, `gave_verdict`, `dropped_suggestion`, `corrected_label`. Each act has an `id`, its `time`, what was measured of the thing (`shot`: `length_s`, `seen`, `people`, `framing`, `camera`, `heard`, `loudness_lufs`, `said`; `version`: `shots`, `length_s`, `shortest_s`, `middle_s`, `longest_s`, as it stood then), where it sits (`at`), and what stood `beside` it that he did not choose: the shots around a kept one, what took the place of one he asked back, how each version he passed over differs, in numbers. Facts, with no conclusion in them. The first page has `kept_lengths`, how long the shots he keeps are (`shots`, `shortest_s`, `longest_s`). An act he took back is gone; a kept shot that neither the film nor any version holds now has `held: false`, and no suggestion may cite it. What rests on held media, or on speech or private words he does not share, is left out and `left_out` is true. Refused (403) to a lane whose work is in another film. |
| `cut0://learning/<project>[?rule=<check>]` | Whether his rules are broken less often. Per standing rule and part: how many `shots` broke it (`breaks` where no one shot does) in each version measured since he gave it, in time order, from the `first` to the `newest`, with `too_few: true` under three versions, and a `line` in the words he reads ("Opening: 2 shots in the first version, 1 in the newest"); with `rule`, each version of that one rule and how many shots it has. `notes_again`: what he said more than once, `times` and `when`. `asks_again_for`: what they ask for again and again without a rule for it, a line each, with their words, how long those shots were and which shots of the newest cut are like that; `ask`: the one to ask them about; `went_against`: the rules they asked the opposite of twice and more since. Counts, no trend and no score. The same limits as `cut0://acts`. |
| `cut0://history/<project>/<part>` | A part's versions in order, each with its `line`, `parent`, what `changed` against its parent (counts of clips added, removed, reordered and trimmed), the owner's `verdict` (its status, not his words), its `export`, and `result`: what it plays now, measured against the owner's standing rules (`rule_count`, `breaks`, `rules` with `check`, `measure`, `says`, `breaks`). A version the owner picked whose file changed since has `as_picked` too: what the shots the film still plays break. |
| `cut0://branch/<id>` | A version of a scene: its ranges in order, parent and rationale. |
| `cut0://concept/<id>`, `cut0://concepts` | Editing concepts: definition, aliases, broader and related ones, Final Cut Pro steps, examples. |
| `cut0://step/<id>`, `cut0://guide/<id>` | A step of the build log, a guide. A guide may say what came out of it in `made`: `clips` (their ids or file names in this film, those of the tries before too), `file` (the working file, such as a .blend, or the folder with all that made it, by its place in the film's folder, where it has to be), `ai_made` and `principle` (what makes it work, in one sentence that says nothing of its look; left out where their words do not show it). What they love of it is then told in their other films with how it was made. |
| `cut0://limits` | How many ranges a version and a decision option carry in `propose`, and how many ranges or edits one `export_fcpxml` carries (the numbers in [limits](limits.md)). |
| `cut0://ask` | What an agent can ask, by what it wants to do: find footage, check a version, hear the owner. |
| `cut0://ask/<tool>`, `cut0://ask/<tool>/<field>` | All a tool takes and what it does with it (`how`, `needed`, `fields`), and the whole `shape` of one field. |
| `cut0://vocabulary` | The owner's feeling words, topic names, scene names, and concept names and aliases, for `find` phrasings. |
| `cut0://levels/<project>` | Where a work sits: its identity, outlet and person records, arcs, series, open setups, checks, overrides and conflicts. |
| `cut0://identities`, `cut0://identity/<id>`, `cut0://outlet/<id>` | Identities (brands) and their outlets. |
| `cut0://bible/<identity>` | An identity's bible as read-only Markdown. |
| `cut0://skills` | What the owner has met, been guided through, done unaided and explained. |
| `cut0://roles`, `cut0://role/<role>` | The agent roles cut0 knows, and one role's mark (for one that hears of all films), works, pushed precedents and changed records. |
| `cut0://arc/<id>`, `cut0://series/<id>`, `cut0://setup/<id>`, `cut0://payoff/<id>` | Story structure across works. |
| `cut0://fact/<id>`, `cut0://override/<id>`, `cut0://reference/<id>`, `cut0://lift/<id>`, `cut0://conflict/<id>` | Platform facts (`f<n>`) and canonical range facts (`rf<n>`), overrides, references, lift proposals and conflicts. A reference that they [keep for all their films](../how-to/keep-and-lock.md#keep-something-you-love-for-all-your-films) has `principle` (`text` and `by`: what makes it work, as an agent read it, or null), `said` (their words), `tries` (what they said of the tries before it, the oldest first), `at` (at the start or the end of that film), `how` (the guide: goal, why, steps, pitfalls), `file`, `ai_made` and `use`, what to do with it. In another film it names neither the film it is from nor its clip. |
| `cut0://md/<project>/brief`, `/precedents`, `/decisions`, `/bible`, `cut0://md/glossary` | Read-only Markdown views. |
| `cut0://skill`, `cut0://skill/<heading>` | How agents work with cut0: a short page (the text of `skills/cut0/SKILL.md`), and one part of the rest (of `skills/cut0/PARTS.md`), such as `cut0://skill/music`. `cut0://skill/parts` lists them. |

Ranges are exact seconds on an asset's own timebase. The times in an address are whole, decimal or a
fraction (`cut0://range/<asset>/1.5-5/2`), and every field that takes an address takes all three.
A range read of a song also gives the beats, downbeats (a guess at the bar, to check before cutting on one), sections, phrases (`music.phrase`), clean entry points (`music.entry`), natural endings (`music.ending`), and music marks inside it.

### Several cameras

Two cameras beside each other hear the same door, the same shout, the same laugh. cut0 keeps the loudness of
every clip as a curve, a value every 50 ms, and works out from many pairs of clips at once by how much each
camera's clock was off, day by day, since a clock may be set on the way or run slow. Nothing is taken for
granted but that: a clock may be in another time zone, or years off, and a camera may write when a clip
began or when it ended (`writes`). A clip that says no time at all, as a camcorder's does, goes by when its
file was last written (`times`), and only once another camera bears it out. Of a clip that is there in
several files, the day a copy was made for the edit is not taken for it. The clock the others are held
against is one whose times are in its clips and name their time zone, or else the one with the most clips.
`clocks` says in `line` and for each camera in `cameras` which it is: `reference`; `agrees` (within two
seconds); `set`, with `settings` by how many seconds it was put right from which day to which (`least_s` and
`most_s` where it ran slow on the way); or `unplaced`, with `why` (`no_sound`, `nothing_shared`).
`pairs_agree` of `pairs_heard` is how many pairs of clips say so. The clips of a camera that could not be
placed stand at the times it wrote. Cameras that shared nothing with the first, but something with each
other, are held against one of their own (`held_against`).

| `view=` | What it gives |
| --- | --- |
| `takes` | The pairs of clips two cameras filmed at the same moment or within `window_s` of each other, those that were heard to fit first, with `clocks`, and the first of the two below. `offset_s` is the second of the first clip at which the second one begins. `told_by` says what a pair goes by: `sound` (the two were heard to fit, to about a tenth of a second; `audio_sync` has how alike they are there, `correlation`, and at the next best place, `next_best`), `clocks` (both clocks agree or were put right, to about a second) or `own clocks` (nothing speaks for it but what the cameras wrote). |
| `angles` | What shows a shot of the film from another side: for each shot of `version` (the film as it plays when none is named; several, with commas, are one cut) the clips of other cameras that show the same moment and that none of those versions has there, with the seconds and how much of the shot they cover (`shows`, of 1). The shots are what the version plays by its own file, and what is inside its rendered pieces where the file says so (`inside_piece`, its `shot` being the number inside); `shots_without_clip` and `pieces_not_known` count what could not be looked for. `asset` is one clip on either side; `folder`, `since`, `device` and `day` are asked of the other side, so `since=1d` is what today's clips add. |
| `retakes` | What one camera filmed again within a quarter of an hour, told by how alike the pictures are, more alike than that camera's clips of other times (`others_alike`). `measured` has what is known of each, and `differs` what differs enough to be seen or heard: sharper, steadier, faces whole, less wind, not too loud. cut0 does not say which is best. |

How good the curve is for this was measured on recordings made for it: two microphones, 2 to 20 metres from
two voices, laughter and knocks, 30 seconds a clip with 20 in common. In a quiet place, up to 20 metres
apart, and with light wind or music beside, it found the right place in every pair; with strong wind in one
microphone in 6 of 8; under loud music, which repeats itself, in none. One pair alone is not proof: two clips of
different moments stood out by 5.3 at most and those of one moment by 9 to 10 in the middle, so a clock is put right only where
two pairs agree or one is far above chance. In 240 made-up days with nothing in common no clock was put right, and with
two clips in common a day 36 of 40 were, all of them rightly. The loudness in eight bands of pitch, every 50 ms,
would find the strong wind in 8 of 8 and the loud music in 5 of 8.

## What an agent never receives

File paths, file names and held material never appear in anything an agent receives. Pictures of the
footage come through `look_at_frames` alone, and sound through nothing. A field
that would carry one comes as `[withheld: path]`. Class P records, such as transcript lines and
private story records, come only when the owner shares them. See
[The owner, agents and privacy](../explanation/security.md#data-classes).

A read that leaves something out for one of the owner's switches says so in one line, `not_shared`,
right after its `uri`: "What people say and private records are left out: the owner has not shared them
for this film." `brief` and `lane_resume` have it too, the Markdown files have it under their title, and
a session's first words (`session_brief`) end with it. Where a check needs the words that are said, the
line names the checks that were not made; where a read looks for people by their faces and the owner has
`vision.faces` off, it says that. The line is made from the switches, the key and the address alone. `acts`
and `learning` say it in their own `line`. It never says how much is left out, or whether anything is: a record that is kept back and one that does not
exist get the same 404, with the same line.

A claim or observation asked for by its id, with `read` or in `export_fcpxml`, gets the same
answer from both. Class N is not found (404). A claim of a class the reader may not see is not
found, held or not; any other claim is refused as held (403) when it is about held media. An
observation is refused as held when the hold covers it. Outside a hold, an observation of an
unshared class P reads as withheld, with its id and range, and exports as that range with only its
id as the clip's note; inside a hold it is refused as held. A run (`cut0://run/<id>`) is refused as
held when its file is held whole, or when it measured what is held now: a music run whose silent
ranges do not cover the hold, or a speech run under any hold.
