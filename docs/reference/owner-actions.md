# Owner actions and settings

Only the owner writes verdicts, settings, holds, precedents, checks, passkeys and their own words.
The database refuses these kinds from anyone else.

Every owner action takes two requests from the board page: `POST /api/owner/begin` with
`{"ops": [...]}` (1 to 50 actions, each an object with `op`) returns the events and a challenge,
and `POST /api/owner/finish` writes them. See [HTTP API](http-api.md#owner-routes-post-board-origin-session).
A refused action says which field to fix.

An action that takes `class` keeps its words with the owner when sent with `"class": "P"`. One whose
record every agent reads whatever it says, such as `identity` or `project_title`, is refused when sent
with it (422, field `class`): nothing marked private is stored as shared.

## Ops

| Op | What it writes |
| --- | --- |
| `verdict` | Accept, reject, pick or edit a claim (`"target": "c12"`), or record an owner-verified verdict (`keep`, `cut`, `revise`, `maybe`, `archive`) on a version branch (`"target": "b12"`, optional `"note"`), locking the verdict against agent overwrites. |
| `words` | The owner's own words about a subject. |
| `answer`, `comment` | An answer to a post, or a comment on one. |
| `confirm` | Confirm an answer a lane relayed from chat, as the owner's own answer with the same words. |
| `setting` | A project setting (below). |
| `hold`, `release` | Hold a file or a range, or release it. Both go for every file of the same clip: a hold on one is on all, and a release by asset clears every hold on each, as one signed event per file. |
| `tag`, `untag` | Add or remove an owner tag on a media asset in a project: `{"op": "tag", "project", "asset", "tag"}` (reserved tags include `"favourite"` and `"reject"`, plus any custom mark up to 64 characters). |
| `note` | Pin a note at a timecode of a sequence: `{"op": "note", "project", "sequence", "t", "text", "class"?}`. Stores a time-anchored `note` precedent starting at `status: "open"` (until a subsequent version/export declares `answers_notes: [noteId, ...]`) and returns the resolved clip, source range, row, scene, and version in `resolution` on finish. |
| `note_status`, `note_verify`, `note_reopen` | Update the owner lifecycle state of a note precedent (`note_verify`: mark answered note verified; `note_reopen`: reopen an answered note to `status: "open"` with optional `reason` until a newer version/export answers it again; `note_status`: explicit `{project, note, status: "open" \| "answered", version?, verified?, reason?}`). Owner-only. |
| `assign_work` | Tie any lane (including followed `claude-code:<session>[.<agent>]` lanes or connected chat lanes) to a part or thread via `scene_work`: `{"op": "assign_work", "project", "lane", "scene"?, "thread"?}` (omit or pass null for both to clear). Owner-only. |
| `ask_agent` | Send an ask from the board to a connected lane, role, or scene (`{"op": "ask_agent", "project", "text", "lane"?, "role"?, "scene"?, "branch"?, "at"?, "class"?}`; `at` is where the version stood as you asked, `{"s": 14.2, "version": "b12", "preview"?}` with the id of the preview that played, which the board sends for an ask made while it plays or is paused): delivered to the lane or role it names in `board_inbox`, `lane_resume` and `brief` (`open_asks`). One that names only a part, or a version of it, goes to the lanes on that part; while no agent is on it (with a live token, and a call to cut0 in the last day), every agent that reads the film's brief or picks up its lane sees it as yours to answer. Marked answered when the agent includes `answers_asks` in `propose` or `board_post`; a second agent's answer is kept beside the first. With `{"take_back": "k12"}` an open ask is taken back. Owner-only. |
| `ask_agent` with `shot_back` | Ask for exactly the shot a version lost or cut short: `{"op": "ask_agent", "project", "shot_back": {"version": "b14", "from": "b12", "shot": 3, "why"?}, "text"?, "class"?, "lane"?, "role"?}`. `version` lost the shot; `from` is the version it was in (left out: the version that one was made from, or is compared with) and `shot` its number there. For a shot you keep that a version breaks, `{"version": "b14", "check": "q7"}` with the keep's id. cut0 adds the clip, the range, where it stood and why it was there, and sends it to the lane that made the version; when no lane did, or it has gone, the next agent to read the film's brief gets it. It closes by itself when a later version of the part plays the whole range again; an agent's answer is kept with it and closes nothing. Refused (409) when the shot is there already, is asked for already, or is of a clip you hold back from agents. The words of a followed version's file stay on your side: send `why` to give the reason to the agent yourself. See [Keep a shot, lock a part](../how-to/keep-and-lock.md). |
| `name_person` | Say who somebody is: `{"op": "name_person", "project", "person", "name": "..." \| null, "face"?, "class"?: "P" \| "D"}` (class `P` unless you say otherwise). `person` is an id of the presence or faces read (`person-1`). The name is kept with the face it was said of, not with the number: it stays with that person when footage comes in and the numbers move, and for footage of them that comes later. A name from a cut0 that kept the number alone is on nobody: `names_open` in the presence read has it, to be given again. `face` is the one you were shown, as the presence read gives it, and goes before the id. A name somebody has already is refused once: send `"same": true` if they are one person, `"same": false` if two people have one name. `"later": true` in place of a name: cut0 does not ask who they are again. Owner-only. |
| `join_people` | Two people of the list are one: `{"op": "join_people", "project", "person", "with"}`. Holds for footage that comes later. The name that stays is that of `person`, or of the one who has a name. Owner-only. |
| `part_person` | In this clip it is somebody else: `{"op": "part_person", "project", "person", "asset"}`. What looks more like the one taken out goes with them, now and in footage that comes later. `join_people` takes it back. Owner-only. |
| `name_place` | Assign or clear an owner-local display name for a tenth-degree GPS coordinate cell (`"37.8,-122.4"`): `{"op": "name_place", "project", "cell", "name": "..." \| null, "class"?: "P" \| "D"}` (default class `P`). Compounds across `/api/board/presence`, `/api/board/media` facets, and plain clip labels. Owner-only. |
| `asset_label` | Set or clear a custom owner display label for a clip (`{"op": "asset_label", "project", "asset", "label": "..." \| null, "class"?: "P" \| "D"}`), overriding the deterministic analysis-driven plain label while preserving `file_name`. Owner-only. |
| `precedent` | A pick, a no, a rule, a note and the rest, in the owner's words, with its scope and status: on a `decision`, or on 2 to 200 versions of one scene compared without one (`branches`); on a `scene` (its id or key) or on a `thread`, or on neither for the whole film. |
| `story_pick` | Pick one option of a choice in the story, for example `{"op": "story_pick", "project": "film", "choice": "versions:sc12", "option": "b12"}`, with optional `text`, `rejected`, `level`, `lock`, `class` and `instead`. It writes one precedent of kind `pick`, class P when asked for or when the decision, or a version compared, is class P. A choice picked already is refused, unless `instead` names its standing pick (`"instead": "t12"`) or the picked version changed since: the new pick then takes the old one's place, in one act. This is checked again as the pick is written, so a second pick of one choice in another begin is refused too. One batch picks a choice once, with `story_pick` or `precedent`. A pick among more than 200 versions is refused with the `precedent` op to use instead; a pick inside a scene whose own pick plays is refused until that pick is reversed; a choice on a scene a change ended is refused with where its material went; an order is picked with `scene_answer`, and a run's versions with `run_pick`. |
| `reveal` | See the reasons of a choice in the story before picking, for example `{"op": "reveal", "project": "film", "choice": "versions:sc12"}`, or of a scene proposal (`"choice": "sp40"`). It records the choice and the options it holds, and those reasons show on the board. It needs the session alone, even once a passkey is enrolled. |
| `scene` | Change the film's scenes, by `action` (below). Scenes are named by id or key. One scene change goes in a batch; it is worked out when asked for and again as it is written, and refused (409) when the film changed in between. |
| `scene_answer` | Answer an agent's scene change: `{"op": "scene_answer", "project", "proposal": "sp40", "answer": "accept" or "decline", "text"?}`. An accepted one is worked out again on the film as it is, and refused (409), with the changes since, when it no longer makes the change it made. |
| `thread` | Make or change a thread across scenes, by `action` (below). The owner changes any thread. |
| `prior_route` | Record, update or end an earlier whole-film route (`add`, `update`, `end`), with its pieces in order and the scene that replaced each piece (below). |
| `version_state` | Update a version branch's explicit build state and metadata: `{"op": "version_state", "project", "branch": "b12", "state"?, "built_s"?, "row"?, "held"?, "held_options"?, "date"?, "verdict"?, "export"?, "class"?}`. Accepts `state` (`"done"`, `"building"`, `"not built"`, `"superseded"`), `built_s`, `row`, `held`, `held_options`, `date` (ISO date or timestamp), `verdict` (`keep`/`cut`/`revise`/`maybe`/`archive` or `{status?, text?}`, marked owner-verified), and `export` (export id `x<n>`, asset id, label, or owner-only Class N `file` path); pass `null` to clear any field. Once the owner writes `version_state` or `verdict` on a branch, agents cannot overwrite or clear it. |
| `hold_answer`, `hold_lift`, `hold_decline` | Answer a held version directly without touching the rest of its `version_state`: `{"op": "hold_answer", "project", "branch", "option"?, "text"?, "class"?}` (answers the hold with a chosen `held_options` id and/or free text, clears `held` and `held_options`, leaves `owner_event` unlocked so the agent can continue building, and delivers a `version_hold` item to both the holding lane and branch author in `board_inbox` and `lane_resume`), `{"op": "hold_lift", "project", "branch", "text"?, "class"?}` (lifts the hold without choosing an option, keeping the branch editable by the agent), or `{"op": "hold_decline", "project", "branch", "text"?, "class"?}` (clears the hold and marks the branch `status: "rejected"` without picking another option on the scene, locking `owner_event`). Returns `hold` (or `holds` when multiple) on finish. |
| `version` | Plan one unbuilt version or build one from chosen ranges without rebuilding the film: `{"op": "version", "project", "scene", "label"?, "direction"?, "parent"?, "methods"?, "concepts"?, "answers_notes"?, "reference"?, "state"?, "planned_s"?, "ranges"?, "song"?, "class"?}`. Writes one `branch` record that appears as an option of `versions:<scene>` with its `parent`. Defaults `state` to `"not built"` when no `ranges` are given, or `"done"` when `ranges` are supplied. Refused with 409 on a scene that plays scenes inside it. |
| `project_title` | Set or update the film's display title: `{"op": "project_title", "project", "title"}` (single line, up to 200 characters). |
| `project_premise` | Set or clear the film's one-sentence premise: `{"op": "project_premise", "project", "premise": "<text or null>", "class"?}`. Owner-set premise takes precedence over agent proposals and cannot be overwritten by an agent. |
| `film` | Choose or incrementally update the film's sections from the newest Final Cut read: `{"op": "film", "project", "sequences": [<sequence asset id>, ...], "names"?, "replace"?}`, `{"op": "film", "project", "parts": [{name?, role?, line?, current, planned_after?, versions?, class?}, ...], "prior_routes"?, "replace"?}`, or incremental `{"op": "film", "project", "patch": [<op>, ...]}` (1 to 50 items, mutually exclusive with `parts`, `sequences`, `names`, `prior_routes` and `replace`). With `sequences` or `parts`, each entry creates a scene under the film whose cut is its project's timeline (`current` for `parts`, or `current: null` with a `name` for a part not built yet, creating an empty scene `cut: null, made: "empty"` with optional `planned_after`), recording `versions` (including `"not built"` versions without `sequence` and optional `held_options`), optional owner `role` (1 to 3 words) and `line` (1 to 300 characters), and optional `prior_routes`. With `patch`, each op is strictly validated and mutates scenes or versions without wiping untouched parts and without needing `replace: true`: `upsert_part` (`{op, scene?, name?, role?, line?, current?, planned_after?, versions?, class?}`), `add_version` (`{op, scene, sequence?, label?, direction?, why?, rationale?, state?, built_s?, row?, held?, held_options?, duration_s?, planned_s?, current?, class?}`), `set_current` (`{op, scene, branch? | sequence?}`), or `reorder_parts` (`{op, order: [...]}`). Without explicit names or labels, sequence-backed items use their Final Cut project name (class P) or `Section <n>` / `Version <k>`. Full `sequences`/`parts` cleanly supersedes an agent-only `film_parts` grouping and is refused (409) once chosen by the owner unless `replace: true` is sent. |
| `practice` | How a guide's step went for the owner. |
| `link` | A link from a record or a range to a concept. |
| `check` | A measurable rule made from a precedent, or a change to one, at `level` work (the default), outlet, identity or person, `lock` default or locked above work. `asset` (optional) holds it for one clip's shots alone, for any measure but `export.duration` and the taste measures. A check made from a standing no refuses an export that breaks it. Measures: `loudness.integrated`, `shot.length`, `motion.held`, `export.duration`, and the taste measures the Taste read uses: `person.run` (`max` shots in a row of one person), `look.posed` (`window_s` after a drop, `words` that count as posed), `hold.payoff` (`max` seconds, `payoff_score`), `action.cut` (`payoff_margin_s`, `setup_margin_s`, `min_score`), `scenery.reveal` (`max` empty views of one place), `person.introduced` (`min_shots`). Every number and word comes from the owner; no measure holds one of its own. A check proposal may name a heard record (`heard: "hd12"`): its quote is checked against the record's text, case and spacing ignored, and it carries `quote_verified` true (with `said` from the record) or false; a check made from it keeps both. A lane's check proposal: `{"op": "check", "project", "proposal": "y3", "level"?, ...numbers}` makes it a check (other numbers change it on the way), `{"op": "check", "project", "decline": "y3", "reason"?}` turns it down, and it is not offered again, with the same numbers or with others from the same words of his or the same acts (422). `text` keeps his own words with a check that rests on no precedent. |
| `rule` | One of his rules as he sees it, whatever records hold it: a precedent in his words, the checks that measure it, or both, written in one batch. Take a suggestion with `{"op": "rule", "project", "suggestion", "level", "text"?}` (`text` when he puts it in his own words), write one with `{"op": "rule", "project", "text", "level"}`, change one with `{"op": "rule", "project", "rule", "text"?, "level"?}`, and drop one with `"drop": true` beside `rule` or `suggestion`. Take a drop back with `{"op": "rule", "project", "take_back"}`, the id of the rule or the suggestion dropped: a rule stands again under its own id with its checks, its reach and what it was before, a suggestion waits for his answer again, and the log keeps the drop and the taking back. One that stands already, or whose words he has written again since, is refused; so is a request to widen a rule he said no to, which an agent makes again. `level` is `work` for this film and `person` for everything he makes; `rule` and `suggestion` are ids of `/api/board/rules`. His words are measured only when they say something a measure here reads, with its number ("No shot longer than 4 s"); other words stand as a rule agents are told and nothing checks. It writes the events of `precedent`, `check` and `lift`, no kind of its own. One answered or dropped meanwhile is refused (404). |
| `allow` | Go against a standing no: `{"op": "allow", "ruling": "t12", "run": "run-4"}` allows it for that run alone, while the run is planned or going, checked again as it is written (an `allow` event naming the run); `{"op": "allow", "ruling": "t12", "for": "good"}` lifts it for good, written as a `reversal` of the no (with optional `text`, the owner's words) marked `"allow": "good"`. A ruling that is not a standing no, both `run` and `for`, or neither, is refused. Agreeing to a plan never allows a no, and a relay never lifts one or gives again one lifted for good: only this action does. |
| `connector` | Turn a Claude Code folder on or off, keep one session's full text, or turn heard on or off for a folder: `{"op": "connector", "folder", "heard": true}` keeps what the person types in that folder's chats as unconfirmed heard records. Off by default. See [Follow Claude Code sessions](../how-to/claude-code-sessions.md). |
| `heard` | Drop a heard record, `{"op": "heard", "id": "hd12", "drop": true}` (its text goes, a marker stays, and it is never kept again), or say which version it is about, `{"op": "heard", "id": "hd12", "about": "b3"}` (no longer a guess). |
| `keep` | Keep a shot: a clip and a range of it that has to stay in the film. From a version, `{"op": "keep", "project", "version": "b12", "shot": 7}` (the shot's `index` in `/api/board/shots`; `in` and `out` narrow it), or by clip, `{"op": "keep", "project", "asset", "in", "out"}` in seconds. `scene` (a part's id, key or name) keeps it in that part; without it the shot may stand anywhere in the film. `text`: the owner's own words about it; `"class": "P"` keeps those words from agents, who still get the clip and the range. Let it go with `{"op": "keep", "project", "let_go": "q12"}`. Stored as a `check` event of the measure `shot.kept`, which the database takes from the owner alone. See [Keep a shot, lock a part](../how-to/keep-and-lock.md). |
| `lock` | Lock a part of the film as it stands in one version: `{"op": "lock", "project", "version": "b12", "scene"?, "text"?, "class"?}`. The part is the version's own (`scene`, when given, must name it). Its shots are written down as they are now, so a version file saved again later is compared with what was locked. A part has one lock: locking it as it stands in another version takes the place of the first. Unlock with `{"op": "lock", "project", "unlock": "q13"}`. Agents may still propose a version of a locked part; it says that the part is locked and what it changed. Stored as a `check` event of the measure `part.locked`. |
| `work_folder` | Follow a work folder, read only, or stop: `{"op": "work_folder", "project", "folder": "<absolute path>", "on": true}`, or `{"op": "work_folder", "project", "claude_code_folder": "<name>", "on": true}` for a folder named as `/api/board/claude-code` lists it. One of `folder` and `claude_code_folder`, never both. With the name, cut0 finds the path itself from that folder's own session lines and checks it as a typed one; a name it knows no place for is refused (404) with "cut0 does not know this folder's place yet: turn on Read its chats for it, or give the folder's full path." No refusal names a path. While it is on, a version file saved there becomes a version of its part. Off by default. See [Follow a work folder](../how-to/work-folders.md). |
| `turn_on` | Say yes to what an agent asked to turn on for a folder, or no: `{"op": "turn_on", "offer": "s4", "seen", "take": ["hear", "follow", "footage:0"]}`. `seen` is the word `/api/board/setup?id=s4` gave with what it listed: when the agent has asked for something else since, the answer is refused (409) and nothing is on. `take` names the lines that stay ticked; an empty list is a no to all. One yes writes everything at once: the film when there is none yet, the chat's key and its hook lines, the folder followed, and each footage folder read in. What is left out is remembered as a no. An offer is answered once (409 after that). An agent asks with `cut0 use`; it cannot answer. |
| `deliver` | How the [film file](../how-to/film-file.md) of a project is made: `{"op": "deliver", "project", "folder"?, "loudness"?, "peak"?, "most"?, "level"?, "phone_mb"?}`. What is not named stays as it was. A folder is kept as its real path, class N: it never reaches an agent. |
| `ingest` | Add a folder of footage to a project: `{"op": "ingest", "project", "folder": "<absolute path>", "title"?}`. `title` names the project when this folder is its first (its id, when none is given); for a project that exists it is left out of the event. Once the event is written cut0 starts the ingest `cut0 ingest --project --folder --title` starts, by the same function: one scan of the folder, the same jobs, the same settings, and nothing sent anywhere. The project and folder events that follow are cut0's, each names the owner's event (`owner_event`), and the project and the folder are kept as made by the owner. The finish answers at once with `ingest: {project, created, job, progress, line}` (`ingests` too when one touch adds more than one folder) and the work goes on in the background; `/api/board/folders` says how far each added folder is. The folder is a real folder on this Mac that cut0 can open: not a whole disk, not the home folder or one that holds it, not a folder cut0 keeps its own files in. A folder the project has already is refused (409) with "folder is in this project already: nothing was started again." (or "... and is being read in now ..."), unless its last scan failed, found nothing or could not read something: then it is looked at again. No refusal names a path. See [Ingest footage](../how-to/ingest-footage.md#add-a-folder-from-the-board). |
| `take_out` | Take a folder of footage out of a project again: `{"op": "take_out", "project", "folder"}`, the folder as it was added (404 for any other). An event of kind `connector` with the source `footage-out`; nothing is deleted. Its clips are in no read of the project from then on, what runs for them stops, and the same folder added again has them back with nothing analysed twice. A clip in another folder of the project stays, and so does one a version uses, until that version goes. See [Ingest footage](../how-to/ingest-footage.md#take-a-folder-out-again). |
| `identity`, `outlet`, `place` | An identity (a brand), an outlet where it publishes, and where a work sits. A relay never replaces one the owner set, and never moves a work out from under an identity or outlet check: only this action does. |
| `lift`, `override` | Lift a precedent to a higher level, or set a rule aside in one work, with the owner's reason. A relayed override never sets aside an owner's pick, no or delegation, any standing no, or a check made from an owner's no or a standing no; a relayed override of an unlocked owner rule with no ruling behind it is accepted and only silences its warning in that work. |
| `arc`, `series`, `setup`, `payoff` | Story structure across works. |
| `reference`, `fact` | A reference with its reason and whether AI made it; a platform fact with its source and date (or, when `asset` + `from_s` + `to_s` + `kind` are supplied, auto-dispatches to a canonical `range_fact`). |
| `range_fact`, `range_fact_check` | Write an open-vocabulary canonical range fact on `cut0://range/<asset>/<in>-<out>` (`{"op": "range_fact", "project", "asset", "from_s", "to_s", "kind", "label"?, "value"?, "confidence"?, "note"?, "class"?}`, zero fixed enum on `kind` or `label`, owner facts default to `source: "owner"`, `checked: "confirmed"`) or verify/dispute an existing range fact (`{"op": "range_fact_check", "project", "fact": "rf<n>", "verdict": "confirmed" \| "rejected" \| "unverified", "note"?}`). |
| `role_merge` | Merge one agent role into another. Both histories stay. |
| `connect` | Connect an agent chat: `{"op": "connect", "project", "scene"?, "thread"?, "role"?, "title"?, "lane"?}`. When `lane` is omitted, cut0 reserves the next distinct `chat-<n>` (refused 403 on `POST /api/tokens`). Once written, cut0 mints its scoped token, joins `role`/`title`, records `scene_work` for `scene`/`thread`, and returns once `connect: {lane, project, scene?, thread?, role?, title?, line, mcp_json}` (`line` is the `claude mcp add` command; `mcp_json` is the `.mcp.json` entry; the token is shown this once only). One `connect` a batch. `{"op": "connect", "project", "lane", "again": true}` connects a chat of that project again: a new token for the same lane with the scopes, budget, scene, role and title it had, in place of one that still worked; the lanes it minted keep theirs; `line` then takes the old entry out first. A lane that is no chat of the project is refused (404), and so is a `scene`, `thread`, `role` or `title` sent with `again` (422). The token and revoke events that follow are cut0's, each names the owner's event (`owner_event`), and the token is kept as made by the owner. See [Connect an agent](../how-to/connect-an-agent.md#connect-a-chat-from-the-board). |
| `disconnect` | Revoke a chat's token, and the lanes minted under it: `{"op": "disconnect", "lane"}`. The finish answers `disconnect: {lane, ended, line}`, `line` being `claude mcp remove --scope local cut0`, with `cut0 hooks remove` behind it when the chat's hooks are on. A lane with no live token is refused (404), and so are `lead` and `run-...` lanes (403). `{"op": "disconnect", "lane", "refused": true}` is for a chat whose token has ended and that still calls: nothing is left to revoke (`ended` is 0) and its refused calls are counted from nothing again. |
| `chat_wakes` | Let a decision of yours start a turn of a chat that has finished its own, or stop it: `{"op": "chat_wakes", "project", "lane", "on": true, "most_a_day"?}`. Off until you turn it on, for one chat at a time; `most_a_day` is 1 to 50, 5 when not named, and counts the turns of all its windows. Disconnecting or connecting the chat again turns it off. 404 for a lane that is no chat connected to the project. It writes a `connector` event with `source: "chat-wakes"`. See [Let a chat hear cut0 by itself](../how-to/agents-hear-by-themselves.md#wake-a-chat-that-has-finished). |
| `passkey` | `authorise` a second passkey, make new recovery `codes`, or `remove` one. |
| `run_go`, `run_decline`, `run_pick`, `run_again` | Agree to a run's plan (`{"op": "run_go", "run", "plan"?, "versions"?, "cost_max_usd"?}`), decline a waiting plan (`{"op": "run_decline", "run"}`), or pick one of its two versions (`{"op": "run_pick", "run", "version"}`), or ask again after a run its money limit ended, with a higher limit for the new run (`{"op": "run_again", "run", "cost_max_usd"?}`; twice the old limit when left out), writing a `run_decision` event (signed with the passkey once enrolled). `run_go` takes `versions`, how many versions the run may export (1 to `run.versions_max`). Until a passkey is enrolled, the board can also call the single-request shorthands `POST /api/owner/run/go`, `POST /api/owner/run/decline`, and `POST /api/owner/run/pick`, plus `POST /api/owner/run/hold` (pause auto-start on a waiting plan) and `POST /api/owner/run/stop` (stop a live run or decline a waiting plan); once a passkey is enrolled, `/run/go`, `/run/decline`, and `/run/pick` return 401 `passkey-required` and must go through `begin`/`finish`. |
| `batch` | Start, pause, resume, or stop a durable unattended batch queue (`action`: `"start"`, `"pause"`, `"resume"`, `"stop"`, ids `bt<event>`, signed with the passkey once enrolled). See [Batches](#batches). |
| `listen_go` | Let cut0 listen to a clip an agent asked for, for example `{"op": "listen_go", "listen": "listen-3"}`. It writes a `listen_decision` event, class P, with the page (its host and full address), the length, the label, the browser where it is the owner's own, and the `consent` line shown before the yes (what saying yes does; in the owner's own browser, that the page plays on after and its tab stays open). A yes covers that listen alone. A yes that could not start it (the listen ended, was declined, or another one runs) is refused and writes no event, and one answer says yes to one listen. One listen runs at a time. `POST /api/owner/listen/go` does the same in one request until a passkey is enrolled; `POST /api/owner/listen/stop` says no to a waiting listen, or stops the running one, and keeps nothing. See [Listen](listen.md). |

### Scene changes

Each is `{"op": "scene", "project", "action", ...}`. A time `at_s` is seconds into what the scene
plays (into both scenes, for `boundary`), a number or exact as `"1001/30000"`, moved to the nearest
frame of the material there and strictly inside it. A name is up to 200 characters, in any script, its
key unique among live scenes, never the film's and never one that reads as a scene's id (`"sc92"`).
The key is the whole name, lowercase, its letters and digits joined by `-`: names that are the same
text once normalised (a ligature, full width letters, Latin accents) share one, and no others do.
The names a split, a divide, a merge or the first cut give when none are sent are the scene's name
and a number, cut short to leave room for it; a change finds them or is refused, never failing. A name is
class D, a label agents may read, and `class` `"P"` keeps it with the owner. A change of boundaries
never changes what the film plays. A change is worked out when asked for (`/api/owner/begin`) and
again as it is written when the log moved in between; one the film moved past is refused with 409,
"the film changed since this change was asked for", and why it no longer fits. See
[Story records](../explanation/story-records.md#the-film-as-scenes).

| Action | Fields | What it does |
| --- | --- | --- |
| `add` | `name`, `parent`?, `after`?, `planned_after`?, `line`?, `class`? | An empty scene inside `parent` (the film by default), after the scene named in `after`, or first with `"start"`, or last, with an optional single-line `line` (1 to 300 characters) and optional `planned_after` (`"start"`, a live scene id/key, or `null`) for where an unbuilt part sits in the film. Not inside a scene that plays its cut, nor deeper than 4 levels. |
| `planned_after` | `scene`, `planned_after` (`"start"`, live scene id/key, or `null` to clear), `class`? | Sets or clears the intended film slot of an unbuilt/unplaced scene without affecting owner-placed built scenes. |
| `rename` | `scene`, `name`, `class`? | A new name. |
| `role` | `scene`, `role` (1 to 3 words on one line, or `null` to clear), `class`? | Sets or clears what the scene does in the story (no fixed list). Takes precedence over agent `scene.role` claims. |
| `line` | `scene`, `line` (1 to 300 characters on one line, or `null` to clear), `class`? | Sets or clears why the scene is in the story. Takes precedence over agent `scene.line` claims. |
| `split` | `scene`, `at_s`, `names`? | Two scenes side by side in place of one that plays its cut (`names` gives both). |
| `divide` | `scene`, `at_s` (a list, in order), `names`? | Scenes inside a scene that plays its cut, at most 4 levels down; its pick stops playing over them. Accepting a list of times (including exact fraction strings from `suggested[].at`, or sending `scene.suggested_op` directly) accepts all of a scene's suggested boundaries in one owner act. |
| `merge` | `scenes` (side by side, in one scene), `name`?, `class`? | One scene in place of several: scenes that each play a cut, or scenes that each have scenes inside them. |
| `boundary` | `scenes` (two, in film order), `at_s` | Moves the boundary between two scenes side by side; a pick on either stops playing. |
| `order` | `scene`, `children` | The scenes inside a scene (or the film) in a new order: every one of them, once. |
| `nest` | `scenes` (side by side), `name`, `class`? | A new scene around them. |
| `unnest` | `scene` | The scenes inside it take its place. Refused while its pick plays. |
| `remove` | `scene` | Takes out a scene that plays nothing and holds nothing, and the scenes inside it. Refused while it or a scene inside it holds a decision, a version, a standing note or ruling (its own, or one on a scene a change ended whose material only the scenes taken out now hold), a thread span, a proposal waiting on it, or the work of a lane that can still work (a revoked or expired lane's work holds nothing). |

### Threads

Each is `{"op": "thread", "project", "action", ...}`. A span is `{"scene", "line"?}`: a scene by id
or key, and up to 300 characters on what the thread does there. A thread spans up to 500 scenes. As
with a scene change, one the film or the thread moved past between begin and finish (a span on a
thread ended in between) is refused with 409.

| Action | Fields |
| --- | --- |
| `add` | `name`, `purpose`?, `kind`? (`"song"`, `"clip sound"`, `"voice"`, `"look"`), `spans`?, `class`? |
| `rename` | `thread`, `name` |
| `purpose` | `thread`, `purpose` |
| `kind` | `thread`, `kind` (`"song"`, `"clip sound"`, `"voice"`, `"look"`, or `null` to clear) |
| `span` | `thread`, `spans` (new ones, or new lines for scenes it spans) |
| `unspan` | `thread`, `scenes` |
| `end` | `thread` |

### Prior routes

Each is `{"op": "prior_route", "project", "action", ...}`. `pieces` is an ordered list of 1 to 100
objects `{"name", "sequence"?, "duration_s"?, "replaced_by"?, "why"?}` where `sequence` is a sequence
asset id in the project, `replaced_by` is a live scene id or key (or `null` when dropped with no
replacement), and `why` is up to 500 characters. `dropped_at` is an ISO date or timestamp up to 64
characters (defaulting to the event time on `add`). As with a thread change, one the film or route
moved past between begin and finish is refused with 409.

| Action | Fields |
| --- | --- |
| `add` | `name`, `sequence`?, `duration_s`?, `dropped_at`?, `why`, `pieces`, `class`? |
| `update` | `route`, and at least one of `name`, `sequence`, `duration_s`, `dropped_at`, `why`, `pieces`, `class` |
| `end` | `route` |

### Batches

Each is `{"op": "batch", "action", ...}` (`action`: `"start"`, `"pause"`, `"resume"`, or `"stop"`).
Only the owner writes `batch` events (agents are refused 403 by the daemon, relays, and database
triggers); once a passkey is enrolled, every batch action requires its signature.

| Action | Fields |
| --- | --- |
| `start` | `project`, `title`, `stop_at`? (future ISO 8601 timestamp), `limits`? (`{max_runs, max_minutes, max_cost_usd, max_versions, max_consecutive_failures, max_retries, min_free_gb}`), `policy`? (`{auto_go, park_on_ruling_conflict, prerender, keep_awake, on_battery}`), `tasks` (1 to 100 ordered objects `{key, scene?, thread?, role?, mode: "agent" \| "ask", text, model?, versions_max?, after?: string[]}` with unique keys and an acyclic `after` graph) |
| `pause` | `batch` (`bt<event>`), `project`? |
| `resume` | `batch` (`bt<event>`), `project`? |
| `stop` | `batch` (`bt<event>`), `project`? |

Policy defaults: `auto_go: true`, `park_on_ruling_conflict: true`, `prerender: true`,
`keep_awake: false`, `on_battery: "continue"` (or `"pause"` to pause dispatch while on battery and
resume automatically once AC power returns). Limit defaults: `max_runs: 100`, `max_minutes: 240`,
`max_cost_usd: 25`, `max_versions: 100`, `max_consecutive_failures: 3`, `max_retries: 2`,
`min_free_gb: 5`.

## Proof

Each owner event records its proof:

- `"session"`: written with the owner's session alone. This is the proof until a passkey is
  enrolled.
- `"passkey"`: signed by an enrolled passkey, with the credential and the assertion, so it can be
  checked against the enrolled key later. Once one passkey is enrolled, every owner action needs
  this, except `reveal`, which changes nothing agents act on.

## The limits of this Mac

| Op | What it does |
| --- | --- |
| `this_mac` | How much of this Mac heavy work may take: `{"op": "this_mac", "limit", "value"}`, `limit` one of `jobs_at_once`, `job_memory_gb`, `job_minutes` and `free_memory_gb`, `value` a whole number, or null for what cut0 works out itself. Each has a range on this Mac (`GET /api/board/this-mac`), and a number outside it is refused (422). It is about the Mac and no film, so it takes no `project`. It holds from the next job on, on a Mac with the cores and memory of the one it was set on. It writes a `connector` event with `source: "this-mac"`, class N: no agent reads it. See [Keep heavy work inside limits](../how-to/limit-heavy-work.md). |

## Settings

Settings are per project, written with the `setting` op. Each has a row on the board: press E until
Settings. What agents may read and what may leave this Mac is under Permissions, what a run does under
Runs.

| Setting | Values | Effect |
| --- | --- | --- |
| `share.speech` | `true`, `false` | What is said in the footage (class P transcript lines), and nothing else, reaches this film's agents, and those given no film. Off by default. |
| `share.private` | `true`, `false` | Every other private record reaches them: names, notes and the rest of the story records, and the owner's words and private claims and facts about the footage. Off by default. |
| `reasons.before_pick` | `true`, `false` | Agents' reasons show on the owner's board before the pick. On unless turned off; off, they wait for the pick or a `reveal`. What agents read of each other's reasons is not changed by it. |
| `presence.say` | `true`, `false` | Agents are told by themselves who and what is seen, counted. One that starts: how much of each person, thing and place is in the film as it is cut, in one line. One that saves a version: what stands out in it, in two lines at most: somebody who is in much of the footage and nowhere in the film, one person far above the rest, a thing that comes back. On unless turned off (Settings, Runs). |
| `chat.pictures` | `true`, `false` | What `show_footage` shows in a chat plays there, loaded from this Mac. No picture goes to the agent. `false` by default. |
| `share.frames` | `true`, `false` | `look_at_frames` gives agents still pictures of this film, which they send to their model's provider. Nothing held, and every picture is counted. `false` by default. |
| `share.frames_call` | a whole number, 1 to 24 | The most pictures one `look_at_frames` call gives. 12 by default. |
| `share.frames_day` | a whole number, 1 to 2000 | The most pictures agents get of this film in a day. 120 by default. |
| `run.provider` | `"anthropic"`, `"any"` | Whether a run may send model calls to a provider other than Anthropic. `"any"` by default. |
| `run.route` | `"anthropic"`, `"fireworks"` | Where a run sends its model calls: Anthropic, or Fireworks (Nexus Auto). `"anthropic"` by default. See [Runs](runs.md#route). |
| `run.versions_max` | a whole number, 1 to 10 | The most versions one run may export, whatever its plan says. 4 by default: the board shows up to four versions of a scene side by side. |
| `run.cost_max_usd` | a whole number, 1 to 100 | The most one run may cost, in dollars, its plan and its change together. 5 by default. See [The money limit of a run](runs.md#the-money-limit-of-a-run). |
| `run.start_after_s` | a whole number, 0 to 3600 | Seconds after which a waiting plan starts automatically unless held (`POST /api/owner/run/hold`). 0 by default (off). An automatic start runs the plan verbatim, never allows any standing no, parks plans that already conflict with a standing no, and re-arms unexpired unheld timers after a daemon restart. |
| `run.keep_awake` | `true`, `false` | Hold `/usr/bin/caffeinate -i -s -w <pid>` while runs or batches are actively running in this project, releasing immediately on idle or daemon stop. `false` by default. |
| `run.critic` | `true`, `false` | Run the critic stage on exported versions and proposed branches before surfacing them to the owner, holding back versions that fail craft checks or diverge sharply from measured references. `false` by default. |
| `vision.faces` | `true`, `false` | Opt-in local-only unnamed face clustering on this Mac (`person-1`, `person-2`, ..., never named) for checking whether everyone is in a cut and who is held at the end. `false` by default. |
| `vlm.cloud` | `true`, `false` | A pass that describes clips may send Anthropic small stills of them (768 pixels at most), their times and the clip's length: never whole clips, sound, speech, file names or anything held back. Turning it on sends nothing by itself. `false` by default. See [What cut0 sends](../explanation/security.md#stills-of-clips). |
| `vlm.cap_usd` | a whole number, 1 to 1000 | The dollars at which that pass stops for the project. 60 by default. Whoever asks for the pass, the lead's key included, may ask for less (`cap_usd`), never more. |
| `vlm.stills_max` | a whole number, 1 to 20 | The most stills of one clip that pass sends at a time. 6 by default. Fewer may be asked for (`max_frames`), never more. |
| `agent.film_parts` | `true`, `false` | Explicitly allows connected project lanes to write or update film parts and versions via `film_parts` even after an earlier owner `film` arrangement (while keeping normal owner authority over verdicts and scenes). `false` by default. |

`run.route` `"fireworks"` and `share.speech` or `share.private` `true` are never on together for a
project: the second one set is refused (409, field `value`) with a fix naming the setting to turn
off, also when both are in one begin.

While cut0 has a Fireworks key, any owner action whose text carries it is refused (422, field
`text`) before anything is written, the same whatever part of the text held it: the event log
cannot be edited, so the key never reaches it.
