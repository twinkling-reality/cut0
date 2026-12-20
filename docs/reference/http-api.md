# HTTP API

The daemon answers on the loopback names of its port only: `127.0.0.1`, `localhost` and `[::1]`. A port
that another program has on one of the two addresses is taken.
Any other `Host` gets 403. A request that is not GET or HEAD and carries an `Origin` other than the
board's (`http://localhost:<port>`) gets 403.

There are three kinds of caller:

- **Agents and the lead**, with a bearer token: `Authorization: Bearer <token>`.
- **The board page**, on `http://localhost:<port>`, with the owner's session in its
  cookie. Requests without it get 401. A program that reads the key folder may send it in the
  `X-Cut0-Session` header instead.
- **Media requests** from the board, signed with the owner's session.

Errors are JSON. A refusal says which field to fix and how, in `line` or in its fields. JSON
request bodies are capped at 1 MiB (413 when larger) and 64 levels of container nesting (400 when
deeper). A body that is not a JSON object, and an address that cannot be read, get 400. A text with a key
to cut0 in it, or with the link that opens the board, is refused whole (422,
[why](../explanation/security.md#keys-in-a-text)).

## Agent and lead routes (bearer token)

| Route | What it does |
| --- | --- |
| `POST /mcp` | MCP. See [MCP server](mcp.md). |
| `POST /api/tools/<name>` | The same tools as MCP, with the arguments as the JSON body. 201 for a write, 200 otherwise. |
| `GET /api/read?uri=<cut0:// address>` | The `read` tool. |
| `GET /api/status` | The lane, its scopes, the log chain check, job counts, running jobs, whether ingest is paused, and project ids. Needs `read`. A run's token gets its own project's jobs and id alone. |
| `POST /api/tokens` | Mint a lane token: `{lane, scopes?, budget?, model?, role?, title?, goal?, project?, scene?, thread?}`. With `project` and a `scene` or a `thread`, the lane works there (the reply's `work`): it reads the whole film, and its writes outside are refused. A mint without them ends the lane's work. Needs `tokens`; the scopes are a subset of the caller's, and each count of the budget at most the caller's. 409 while the lane has a live token. Refused for `lead`, `run-...`, `chat-<n>` (reserved for board connects, 403), and a lane another lane minted first (the lead mints those), and for the role `lead` or `owner`. 429 when a caller other than the lead mints in a tree that holds 20 live lanes or minted 60 lanes in the last hour. |
| `POST /api/tokens/revoke` | Revoke `{lane}` (every token of the lane) or `{token}`, and every live lane minted under that lane once it has no live token. Needs `tokens`; by lane, only the lead, the lane's first minter or the lane itself, and `lead` only the lead. Returns `{line, ended}`, `ended` the number of lanes left with no live token. |
| `POST /api/tokens/keep` | `{lane}`: keep the chat's key in the key folder for its hooks ([a chat's key](../explanation/security.md#a-chats-key)). Answers `{lane, kept, line}`, never the key. 409 when the running cut0 no longer has it: connect the chat again. Lead only. |
| `POST /api/setup` | `{folder, project?, title?, hear?: {hooks}, follow?: {versions}, footage?: [{folders, clips, stills, sounds, seconds, about, bytes}], again?, adds?, stands?}`: put one question to the owner about what to turn on for a folder ([the page](board.md#turning-cut0-on-for-a-folder)). Answers `{state, id, url, project, on, offers, clips, signed}`: `waiting`, `on` when nothing is left to ask, `no` when he refused it. Turns nothing on, and cut0 reads nothing there. `signed: false`: nobody has had the board open for 30 days. `adds: true`: footage alone, for a film that may be new under the `project` given; it joins what already waits in that folder. `stands: true`: the question that waits there as it is. Lead only, and what `cut0 use` and `cut0 ingest` call. |
| `GET /api/setup?id=s4` | How that question stands: `waiting`, `yes` or `no`. Lead only. |
| `POST /api/backup` | A backup now. Lead only. |
| `POST /api/import/board` | `{project, from}`: import an earlier board. Lead only. |
| `POST /api/import/fcp` | `{project, backups: {root?, library?}}`, `{project, bundle}` or `{project, copy}`: read a Final Cut library. Lead only. |
| `GET /api/import/fcp/watch` | The library watches. Lead only. |
| `POST /api/import/fcp/watch` | `{project, backups?, on?}`: read again after each new finished backup, or stop. Lead only. |

## The question before the lead's token

Any program can listen on a port and say it is cut0. So before the `cut0` command sends the token in
`lead.token`, it asks:

| Route | What it does |
| --- | --- |
| `GET /api/proof?n=<32 random bytes, base64url>` | `{proof}`: the HMAC-SHA256, in base64url, of `cut0 lead`, `n`, the address (`127.0.0.1` or `::1`) and port the request came in on, and the address and port it came from, each on its own line, keyed with the lead's token itself (the log keeps only its SHA-256, which does not answer the question). 400 for another `n`. Needs no token and tells nothing else. |

The command works out the same value from the token in its file and compares the two in constant time. Only
then, and on the same connection, does it send the token. A program that passes the question on to the
real cut0, whenever that one starts, gets an answer for another connection than its own.

cut0 reads `lead.token` at its start. Without the file it makes a new token and writes it there, and the
old one is worth nothing. When the file is moved while cut0 runs, cut0 goes on with the token it read, the
command has none to send and says so, and a stop and a start make a new one.

With `&lane=<name>` it is the same proof for a chat's key: over `cut0 lane <name>`, keyed with that key
itself, from the file cut0 keeps while the chat's hooks are on. A chat cut0 keeps no key for gets an answer
of the same shape, which fits no key.

## What a chat hears by itself

Three calls for an agent's program, not for the agent: no MCP client is offered them, and a run's token
is refused. Each is `POST /api/tools/<name>` with the chat's own token (scope `read`), and answers
`{text, heard}`: words to put in front of the model, or `text: ""` when there is nothing to say. The
words are what the same token gets through the other tools, and no more.

| Tool | Arguments | Its words |
| --- | --- | --- |
| `session_brief` | `session`, `helper?`, `again?` | The brief at the start of a session or of a helper. `again`: a session that goes on, so only what is new. |
| `turn_news` | `session`, `helper?`, `wait?` | What the owner decided since this session last heard. `wait`: hold the call until a decision of the owner's is to wake the chat, where [`chat_wakes`](owner-actions.md) is on. `again: true` says to ask once more, `spent: true` that the day's number is used up, `off: true` that it is off or the token has ended. |
| `version_faults` | `session`, `helper?`, `cwd?`, `files?`, `at?`, `said?`, or `version?` | What is wrong with the versions of `files`, and with those this session saved; without `at`, all of it. `at`: `step` after a tool; `helper` when a helper has ended; `end` when the turn ends, which also gives the [line for the person](../how-to/agents-hear-by-themselves.md#what-the-chat-tells-you) when there is something new to look at. `said`: the ids of such an address that stands in the answer already (`b3-b4`). |

Once the words are in front of the model, send `turn_news {heard: <the answer's heard>}`. What was never
said to be heard is told again; to another `step` of the same session only after five seconds, as several
tools may end together. What has no room in one answer comes with the next ones. These calls have a budget of their own beside the lane's, five times its
calls a minute, and one that says nothing leaves no line in the activity log.

## The owner's session

At its first start the daemon makes the owner's session secret (32 random bytes) and keeps it in the key
folder. At each start it makes a one-time code and a link to the board with it. The link is printed to a
terminal only, never into a file or a pipe, so it is in no log; `cut0 board-link` prints the current
unused one.

| Route | What it does |
| --- | --- |
| `POST /api/session` | `{code}` from the board page: trades the one-time code for the session secret (persisted in `keys/session` across restarts) and sets a host-only `HttpOnly; SameSite=Strict; Path=/` cookie (`cut0_session_<port>`) so reloads, extra tabs, and restarts stay signed in. Returns `{signed_in, line}`: the secret itself is in the cookie alone, which no page script can read. A used or wrong code gets 403. |
| `GET /api/session/status` | Board origin only (no session required): `{signed_in, passkey_enrolled, can_passkey_signin, cookie}` so the first page knows whether an `HttpOnly` cookie session is already active or passkey sign-in is available. |
| `POST /api/session/passkey/begin`, `POST /api/session/passkey/finish` | Board origin only (no session required): WebAuthn passkey sign-in when no session cookie exists. `finish` verifies the assertion and sets the `HttpOnly; SameSite=Strict; Path=/` cookie without exposing the raw session secret to page scripts. Owner writes still require a passkey assertion. |
| `POST /api/session/logout` | Board origin only: clears the session cookie; optional `{rotate: true}` (when authenticated) rotates the persisted session secret. |

The browser sends the cookie with every board and owner request; the page never holds the secret. Thirty
passkey sign-ins may be begun in a minute, and thirty may fail; past that the answer is 429 until the
minute has passed.

## Owner routes (`POST`, board origin, session)

| Route | What it does |
| --- | --- |
| `POST /api/owner/begin` | `{ops: [...]}` or one op: returns the events the action would write and a challenge. With a passkey enrolled, also `publicKey`, the options for `navigator.credentials.get`. |
| `POST /api/owner/finish` | The events and the challenge back, with `assertion` once a passkey is enrolled. Writes the events; 201 with their ids. |
| `POST /api/owner/passkey/begin` | Options for `navigator.credentials.create`: the first passkey, or one more with `ticket`, or a replacement with a recovery `code`. |
| `POST /api/owner/passkey/finish` | The new credential. |
| `POST /api/owner/frame-lookup` | A picture, as its own bytes or as JSON: the clip and time it shows. Nothing is written, and the picture is deleted after the lookup. |
| `POST /api/owner/run` | Start an Ask or Agent run (accepts optional `scene`, `thread` for story `th<n>` or Ask conversation threads, `version` for `b<n>` or `x<n>` anchors, `cost_max_usd`, the most this run may cost, and `again`, the run its limit ended that this one asks again; returns `run`, `scene`, `thread`, `branch`, `version` and `paid` in `202`). See [Start Ask and Agent runs](../how-to/runs.md) and [Runs](runs.md). |
| `POST /api/owner/run/go`, `/run/decline`, `/run/hold`, `/run/stop`, `/run/pick` | Agree to a plan, decline a waiting plan, hold a waiting plan from auto-starting, stop a live run, pick a version. |
| `POST /api/board/preview` | Make a preview for the owner, with the same recipes as the `preview` tool. |
| `POST /api/board/stills` | First frames for the owner: `{"stills": [<preview request>, ...], "focus"?: true}`, at most 24, each a request as the story read gives it (a scene's or a version's `preview.request`, or a suggested boundary's `still`), or for a Final Cut project its first 60 s: `{"project", "recipe": "range", "of": {"asset": <sequence>, "in": 0, "out": <its length, at most 60>}}`, or for a version that came with its own movie `{"movie": <its preview id>}` (`waiting` while that movie is being checked). With `focus`, the first is the one in focus, made before any waiting in line. Top-level errors (missing or oversized `stills`, unknown top-level key, non-boolean `focus`) refuse the call with 422. Otherwise answers 200 within 300 ms `{"stills": [{id, status, url?, width?, height?, aspect?, why?, field?, fix?, problems?, line?}]}` in order: `ready` with a URL on the board's origin, signed with the owner session, that expires in an hour, plus `width`, `height` and `aspect` (`width / height` rounded to 4 decimal places); `pending` while it is being made (ask again); `waiting` (with `line`) when more first frames are being made than cut0 makes at once and lets wait; `none` with `why`, true of the media: `no picture` (sound alone or gaps), `not in cut0` (its first picture's file, or what the request names, is not one cut0 has or can serve), `held`, `not opened` (it sits in an unexpanded compound clip or clip reference whose referenced sequence is absent, empty, cyclic or past the nesting depth limit), `not drawn` (an unrenderable opaque item with no media or generator/title card) or `cannot be shown` (any other reason, such as a clip past the end of its file); `refused` (with `id: null`, `field`, `fix`, `problems` and `line`) when one item is malformed or invalid (without refusing the other items in the batch); `failed`. A still is the first picture the range shows that cut0 can serve, found from its first frame (the topmost clip; black, a gap, sound alone, a held moment or a file cut0 cannot serve passes to the next picture), whatever comes later in the range. When no playable clip appears and a Final Cut generator or title (`fcp.generator`, `fcp.title`) occupies the frame with no underlying media clip, cut0 renders a neutral geometric card carrying no private title or template text. Every still is rendered as a JPEG at the displayed source frame's rotated native aspect ratio (accounting for 90/270-degree display rotation, bounded to 480 px on its long edge with even dimensions and no black pillarbox or letterbox bars), made apart from previews and never behind them. Unfinished still and preview requests persist in SQLite and resume cleanly on restart after re-checking current holds. |
| `POST /api/board/base?project=` | The body is an FCPXML file of one of the owner's timelines, kept as a base for `export_fcpxml` (UTF-8, at most 32 MB, 20,000 items and 150,000 elements). 201 with the base: its id, `base_version`, length, rate and the library timeline it matches, if one does; the same file again answers the base already kept. See [Final Cut Pro](../explanation/final-cut-pro.md#export-over-the-owners-timeline). |
| `POST /api/board/base/folder` | `{project, folder}`: the folder cut0 looks in for a project's bases, never writing there; `folder: null` stops looking. Refused for ~/Movies, cut0's data folder and its key folder, and anything inside them. |
| `POST /api/board/seen` | `{project, event_id?}`: update the owner's local per-project review watermark (`owner_seen`, defaulting `event_id` to the current log head) and return `{project, seen, since_seen}`. Board origin and session only; does not require a passkey. |
| `POST /api/board/lyrics` | `{project, asset, lyrics, persist?: boolean}`: local on-demand lyric line alignment from owner-supplied lyric text against local speech/vocal and musical phrase/onset structure. Session-only board route. Raw lyric text is processed in memory only and is never written to `events`, `observations`, `claims`, `range_facts`, `calls`, FTS tables, WAL, or log files; when `persist` is `true`, only text-free `lyric_line` timing slots (`kind: "lyric_line"`, `label: "line-N"`, `value: {line_index, line_count, syllables, anchor}`) are persisted as range facts. |
| `POST /api/owner/reanalyse` | `{project, layer, assets?: [assetId, ...], downstream?: boolean}`: queue a non-destructive single-layer re-run (`vision`, `faces`, `motion`, `loudness`, `sound`, `speech`, `music`, `meta`, `prints`, `segment`) for one project or specific assets. Previous runs and observations are preserved so runs can be compared via `/api/board/analyzers`. Returns 201 with `{project, layer, queued, skipped, jobs, preserves_history: true}`. |
| `POST /api/owner/choose-folder` | `{what?}`: opens the Mac's own window for choosing a folder, `what` `"footage"` (default) or `"versions"`, and answers once it closes: `{folder}`, the full path, `{folder: null}` when none was chosen, or `{none: true}` where no window can open. What runs is fixed (`osascript`, macOS's `choose folder`), started without a shell. One window at a time: another request closes the one before it, and so does the page that asked going away. Nothing is written. |
| `POST /api/owner/show-in-finder` | `{project, asset}`: points at the file of a clip held whole in the Mac's Finder, and answers `{shown: true}`, or `{none: true}` where Finder cannot be opened. The path is the one cut0 recorded, and is not in the answer. 409 for a clip not held, 404 (`code: "gone"`) when the file is not there any more or another has taken its name. What runs is `open -R`, started without a shell. Nothing is written. |
| `POST /api/owner/count-folder` | `{folder, project?}`: what is in a folder before it is added: `{name, clips, more?}`, `more` when it was counted for 3 s and there is more. Refused as `ingest` refuses it, with `project` also when it is in that film already (`code: "in-film"`). Nothing is read in or written. |
| `POST /api/owner/leaving` | `{project, folder}`: what would leave the film with a folder taken out (the `take_out` action): `{name, clips, stay, shared}`. `clips` are in the film through this folder alone, `stay` of them stay because a version uses them, and `shared` more are in another folder of the film too, as the same file or as another file of the same clip. 404 for a folder that is not the film's. Nothing is written. |
| `POST /api/owner/try-again` | `{project, folder, why?}`: try again what failed in one folder of footage, by its path as `/api/board/folders` gives it. The tools and the files are looked at first; then what is put right is queued, or, with nothing put right, what stands first in the folder's `problems` where trying again may work. `why` names one cause only. Finished jobs are not run again. Returns 201 with `{project, requeued, by_kind, left, then, scans, line, progress}`, `progress` the folder's `ingest`. 409 while what stops it is still so ("Not tried: ffmpeg is missing.") or when nothing there failed; 404 for a folder that is not the project's. |
| `POST /api/owner/deliver/look` | `{project, files?, own?, without?, anyway?, back?}`: what a [film file](../how-to/film-file.md) would be made of, part by part with where each starts, and what stands in the way. Nothing is made or kept. `files` names the movie of a part by its scene id; `own` lists the parts cut0 is to make from their clips. |
| `POST /api/owner/deliver/make` | The same, with `phone_mb?`: 202 and the film file is being made; 200 when nothing changed or one is being made already; 409 with `problems` when something stands in the way, and nothing is made. What was settled is kept. |
| `POST /api/owner/deliver/stop` | `{project}`: stops the film file being made. 409 when none is. |

The challenge is SHA-256 over the events, the log head and a random nonce. It is usable once, for
five minutes. See [Owner actions and settings](owner-actions.md) for the ops.

## Live stream (`GET`, board origin, session)

`GET /api/owner/stream` sends what agents are doing as it happens, as Server-Sent Events
(`text/event-stream`, `Cache-Control: no-store`, `X-Accel-Buffering: no`). Like the owner routes it
needs the board page and the session: 401 without the session, 403 from anywhere else or with
another `Origin` (a same-origin `GET` carries none), 405 for another method (`OPTIONS` gets 204, as
on every route), 503 while cut0 is stopping. A stream opens whenever fewer than four are open;
past four, the oldest gets `close` and ends and the one asking is served, at most 12 times a minute:
past that, 429, and the stream refused ends none. `EventSource` cannot send the session header, so the page reads
the stream with `fetch()`, and reconnects itself when it drops, sending the id of the last message
it read as `Last-Event-ID`. Browsers keep six
connections to one host, so a board shares one stream across its tabs. See
[Live activity](../explanation/live-activity.md).

| Event | Id | Data |
| --- | --- | --- |
| `hello` | yes | First: `line`, `resumed` (whether `Last-Event-ID` was taken), `heartbeat_s`, and `page`, the mark of the board's files: another mark than before means the page was opened on other files. It also carries `retry: 2000`, which only clients that reconnect on their own read. |
| `call` | yes | One row of the activity log, as `/api/board/activity` lists it, with `role`: the lane's `{role, name, mark}`, or null, and `line`: the call's plain line, a verb and its object (the one its connector or run wrote, or for a door call the line made from its tool and arguments). A call seen from both sides arrives as two rows; the one kept second carries `link`, with the other's `id`, so a client shows the pair once. |
| `event` | yes | One event of kind `role`, `role_join`, `role_merge`, `post`, `answer`, `comment`, `run_decision`, `scene` (the owner's scene change, or answer to a proposal), `scene_proposal` (an agent's, without its reason), `thread`, `scene_work` (a lane given a scene or a thread), `listen_decision`, `version_state` (with `held_options` stripped of `note`/`recommended`), `version_hold`, `version_result` (a version measured against at least one standing rule: `branch`, `scene`, `state`, `rule_count`, `breaks`, `line`, `rules` with `check`, `measure`, `level`, `says`, `breaks`, `shots`), `asset_tag`, `project` (a film made), `project_title`, `project_premise`, `range_fact`, `range_fact_check`, `note_status`, `prior_route`, `batch`, or `batch_state`: `{id, time, kind, project, ref, class, by, data}`, with a fixed set of the event's fields in `data`. |
| `running` | no | `{running}`: each call in flight that the runner or the Claude Code connector reports, with its lane, tool, plain line, start, project and `role`. |
| `agents` | no | `{agents}`: the roster, each role with `role`, `name`, `mark`, `state`, `doing`, `title`, `team`, `lane` and `last_seen`, as `/api/board/agents` gives them. |
| `waiting` | no | `{decisions, runs, scenes, held, listens}`: open decision posts (with `by` and `time`), runs whose plan waits for a yes (`needs: "plan"`) or whose versions wait for a pick (`needs: "pick"`), agents' scene changes waiting for an answer (`{proposal, project, lane, by, action, time}`), held versions waiting on the owner (`{branch, project, scene, label, held, held_options?, by, time}` with `note`/`recommended` stripped), and listens waiting for consent (with `by` and `time`). |
| `jobs` | no | Ingest progress: `{total, finished, idle, by_status, running}`. |
| `followed` | no | `{sessions}`: the Claude Code sessions of the folders that are on with a step kept in the last hour or a call in flight, newest first, at most 8, each as `/api/board/claude-code/session` gives it (without `time`). Sent again when a row is kept or a call in flight starts or ends and it changed, so the board need not poll. |
| `work_folders` | no | The work folders followed now ([Follow a work folder](../how-to/work-folders.md)): `on`, `versions`, `problems`, `no_why` (counts), `newest` (the 20 versions changed last: `id`, `project`, `branch`, `part`, `version`, `revisions`, `changed`, `preview`, which says `ready` only when the checks on the movie and its comparison with the movie before have ended, `checks` for whether its movie has been checked, and `compare` for where that comparison stands), `problem_list` (20 at most: `id`, `project`, `reason`), `line` and `mark`, which changes with anything in them. No path and no file name. Sent again when a followed version appears or changes, its movie becomes ready, a check or a comparison ends, or a file that cannot be used appears or goes, so the board reads the story and `/api/board/work-folders` again without a timer. |
| `log` | no | Only when the event log does not hold together: `{whole: false, saves, event, line}`, the first event that shows it, the line for the owner, and whether cut0 writes to it all the same (`--accept-log`). `{whole: true}` once it holds together again. |
| `resync` | yes | `{reason, skipped, line}`: the stream cannot go on from the client's id, `unknown` (an id of another log, or one ahead of this log) or `behind` (more than 1000 changes behind). Read the views again; the stream goes on from the head. |
| `close` | no | cut0 is stopping; the response ends. |

An id is `<log>-<event id>-<call id>`: the log's fingerprint (the first 8 hex digits of its first
event's hash), then where the client stands in the event log and the activity log after that
message. Sent back as `Last-Event-ID`, it gives every kept message after it, each once; an id of
another shape gets 400 (`last-event-id`). Messages without an id are state: each replaces the last
of its kind, and goes out when a client connects and when it changes. A comment (`: keep-alive`)
goes out every 15 seconds to each client that is reading. A client that stops reading for a minute
is disconnected. Class N never goes out.

## Board routes (`GET`, board origin, session)

| Route | What it holds |
| --- | --- |
| `/api/board/state?project=` | Projects (each with `last_worked`, the latest ISO timestamp across events, activity calls and jobs for that project, or null for an empty project), the queue of open decisions, posts, `since_seen` counts since the owner's last `POST /api/board/seen` watermark, and for a project its assets, claims, jobs and exports (each with `downloaded`, the ISO timestamp when the export was first downloaded via `/api/board/export/<id>`, or null). `stream` is where the live stream stood at this read: sent as its `Last-Event-ID`, it gives all that came since. |
| `/api/board/post/<id>`, `/api/board/asset/<id>` | One post, with `scene` (the id of the part of the film it is about, when the agent named one the project has, else null; the list in `/api/board/state` gives the same), and on each answer passed on from the owner's chat `by` (who passed it on, as a roster entry); one asset with its observations and claims. |
| `/api/board/asset/<id>/record` | One asset whole in one call: details, `hold` (true, its held ranges or null; of a clip held whole nothing found in it is given but `taken`, and of a held range not the words said in it), `held_file` of a clip held whole (`{name, folder, size}`: its file's name, the folder it is in from the one added, and its bytes) and `like` as in the media read, `analysis` (`seen`, `people`, `motion`, `loudness`, `sound`, `quality`, `moments`, `analyzers`), `analyzer_history` (every run across versions), observations, claims, owner words, steps, links, timeline uses, and jobs. `who`: the people in it, those seen longest first, each with `id`, `name` (null until the owner gives one), `seconds`, and `likely` where it is only likely that it is them. A job that failed has `reason`: `{why, ready, line, fix}`, why it failed and what fixes it, as things stand now. |
| `/api/board/export/<id>` | An export's FCPXML file, as a download. On `GET` (not `HEAD`, and only when the file exists on disk), the daemon records an idempotent `export_download` event once so `downloaded` carries the first download ISO timestamp across state, run and story reads. |
| `/api/board/export/<id>/about` | What that file is, without taking it: `id`, `project`, `name`, `time`, `url`, and `version`, the version it is of, or null. |
| `/api/board/media?project=` | A project's media with facets by `day`, `device`, `place`, `kind`, `held`, `used`, `film` (`in`/`out`), `folder`, `tag`, `sequence`, `has` (including derived `music.timing`), `seen`, `person` (matches id or owner name), `camera_motion`, and `framing`, each also a filter. Carries top-level `people` (each person's clips, seconds, ranges, recurring flag, and owner name) and `face_clustering` (`algorithm: "track-first-v2"`). Each asset carries `file`, `name`, `label` (what the clip is called) with `label_source` (`owner`: the owner named it; `given`: somebody named its file; `analysis`: what was seen; `filename`: only the camera named it), `label_short` (up to six shorter names, the longest first, each the one in so many letters that the fewest other clips could have; null when there are none), `held` (`held`, `partly` or `open`; one `held` is called by its owner's name or its file's, and has nothing of what was found in it but when it was taken), `like` (`{id, name}`, only on a clip held for looking like another held one: that one), `film` (scenes, ranges, versions), `folder`, `tags`, `sound_status` (when unanalysed), `note`, `seen`, `people` (`{max, frames_with_people, clusters}`), `motion` (`median_ydif`, `max_ydif`, `held_frames`, `camera_dominant`, `camera_speed_mean`, `camera_grow_mean`, `camera_states`), `loudness` (`integrated_lufs`, `lra_lu`, `true_peak_dbfs`, `peak_momentary_lufs`, `clipping`), `sound` (`top`, `speech_s`, `speech_share`, `has_laughter`), `quality` (`aesthetics_mean`, `aesthetics_max`, `aesthetics_min`, `utility_frames`, `shot_changes`, `framing_dominant`, plus v6 `sharpness_mean`, `luma_mean`, `warmth_mean`), `moments` (per-moment `seen`, `people`, `sound`, `motion`, `loudness`, `framing`, `aesthetics_mean`), and `analyzers` (latest extractor/tool/version/run/count per layer). `index=1` gives every clip in one short row (`clips`: id, place in `shapes`, place in `days`, what was found as the bits of `bits`), with a clip that is there in several files once, and the ids of its other files under its own in `copies`. |
| `/api/board/footage?project=` | Single-query compound footage search across all time-ranged measured layers and stored range facts (`view=ranges\|clips\|takes\|beats\|concepts\|people`, `q` (the words a shot is described with), `people=none\|one\|two\|more\|unsure\|not_looked`, `faces`, `time_of_day=morning\|afternoon\|evening\|night\|unknown`, filters `seen`, `not_seen`, `person`, `place`, `sound`, `camera_motion`, `framing`, `no_speech`, `has_speech`, `speech_q`, `min_aesthetics`, `max_aesthetics`, `exclude_utility`, `min_motion`, `max_motion`, `min_lufs`, `max_lufs`, `no_clipping`, `has_stutter`, `device`, `day`, `from`, `to`, `in_film`, `concept`, `analyzer`, `analyzer_version`, `min_duration_s`, `max_duration_s`, `window_s`, `diff_camera`, `sort=relevance\|opening\|aesthetics\|motion\|loudness\|duration\|time`, `limit`). Every match returns exact `[from_s, to_s]`, raw numeric measurements, and analyzer/version provenance. |
| `/api/board/analyzers?project=` | Inventory of every analyzer, tool, and version recorded on the project (`?asset=&layer=&extractor=&run_a=&run_b=&limit=`), multi-run preserved assets, and structured run-to-run diff (`added`, `removed`, `changed`, `numeric_deltas`) when comparing `run_a` vs `run_b` (or automatically comparing previous vs latest for `asset` + `layer`). |
| `/api/board/stills-sent?project=` | What the cloud pass that describes clips sent for a project: `on` (the project setting `vlm.cloud`); `stills`, of how many `clips`, and when the `last` left, every time they left counted, whether the call was answered or not (a call that is going is counted once it ends); `cost_usd` with `unknown_costs`, how many of those costs are not known: each of these is in the sum as the most it could have been; `max_px` (the longest side of a still); and the owner's two limits, `cap_usd` and `stills_max` (the settings `vlm.cap_usd` and `vlm.stills_max`). |
| `/api/board/folders?project=` | Distinct registered roots and media directories for a project: `{project, folders: [{id, path, name, count, kinds, ingest?}], failed}`, `kinds` the count by type. The whole project's count is `assets` of its entry in `/api/board/state`, by type: a clip is counted once, with Final Cut Pro's own entry for it and any other file of it; `no_file`, when there are any, is how many of those only Final Cut Pro has. `failed` is what failed in the whole project by the kind of job (`speech`, `vision`, `proxy`): `{<kind>: {clips, why, ready, reason?, fix?, now?}}`, how many clips it failed on, the cause to fix first in a few words with no file named, and `now` in place of `reason` and `fix` once it is put right. A folder added to the project (by the owner's `ingest` action or the lead's `cut0 ingest`) has `ingest`, how far its reading-in is, from its scan job and the jobs on the clips under it: `state` (`waiting`: the scan is queued; `finding`: the scan runs; `reading`: jobs on its clips are not finished; `done`; `partly`: nothing runs, and tasks failed or files were left out; `failed`: the scan failed), `line` (the same in a few plain words with how much of it is done, short enough for one row: "Waiting to start", "Finding clips, 25 percent", "Reading in, 14 percent", "Read in", "Nothing read in", or what is wrong: "ffmpeg is missing", "2 files damaged"), `waiting` (why nothing moves now, while the folder is not finished and ingest waits: "This Mac is busy now. Reading in goes on by itself when it is not."), `problems` (what failed or was left out, one entry a cause, the one to fix first at the head: `{why, ready, again, fault, steps, files, folders, row, say?, line, said, fix, now, names?}`: `why` the [cause](../how-to/ingest-footage.md#see-what-failed-and-why), `ready` whether it is put right by now and `now` what was, `again` whether trying again may work, `fault` false for what is no failure, `row` a few words (`say` the same in whole words for a need of this Mac) and `line` a sentence, `said` the tool's own words when the cause is not known, `fix` the step that fixes it, `names` the files, inside the folder), `wrong` (the same in whole sentences: "10 tasks failed: ffmpeg is missing. Fix: brew install ffmpeg."), `files` while finding (`{done, total}`), `steps` (`{finished, total, failed}`, the newest run of each kind of job on each clip; one that failed is not finished), `unreadable` when the scan could not read some files, and `job` (the scan's id). A folder clips only sit in has no `ingest`. See [Ingest footage](../how-to/ingest-footage.md#follow-progress). |
| `/api/board/search?project=` | The owner's search over moments and the names of clips (`kind=name`). See [Media analysis](../explanation/media.md#search). |
| `/api/board/find?project=&q=` | Unified board search across decisions, precedents, standing notes, revealed reasons, held versions, posts, and run answers with match snippets (`marks`) and blind-audition gating. |
| `/api/board/activity`, `/api/board/activity/<id>`, `/api/board/activity/now` | The activity log by lane, time or record; one call; each lane's last call and checkpoint and the calls in flight. Reasons for a choice the owner has not ruled on, and a scene proposal's reason until the owner answers it or looks, read "hidden until you pick", here and in the stream's call frames (see [Story records](../explanation/story-records.md#choices-and-options)). |
| `/api/board/agent-work?project=` | What each chat does on a film. `chats`: each one with a step in the film since the day began, with something it made in it, or that made one of `asks`, those that work now first, each `{id, name, working, since, last, helpers, doing, made, counts, read, notes}`. A chat is one conversation: a key cut0 gave it, the keys made under that one and the Claude Code session that calls with it are one, under one `name`, the one the film and Settings have for it (the title of its work, else its program or its number; the session's own title where it has no key). `since` when the work it is in began, with no pause longer than ten minutes, null when it does not work now; `helpers` `{today, working}`; `doing` `{text, time}` one sentence of its own on what it works on, or did when it has stopped: the step it marked as in progress on its task list, its newest checkpoint, or the title it gave a helper; null when it wrote none. `made` newest first, at most 200 (`counts` says how many of each kind in all), each `{kind, id, time, scene, place, text}`, `kind` `version`, `question`, `change`, `rule`, `post` or `file`; `read` how many clips it and its helpers read, `notes` how many notes on clips they wrote. `asks=` takes ids of things that wait, with commas, at most 200; `asked` gives for each one a chat made that chat's `id`. |
| `/api/board/chats?project=` | The chats connected to a project (an owner's `connect`, or `cut0 connect --project`) whose token works, or whose ended token was refused since: `chats`, newest first, each `{lane, title, role, connected, live, heard, refused, agents, hears}`: `connected` when its newest token was made, `live` whether that one works, `heard` when a call last came with it or null, `refused` `{times, first, last}` for the calls that came with a token of the chat that has ended, or null, `agents` how many lanes with a working token it minted, `hears` the titles of the projects it hears of, or null for all. `everywhere`: the same of the chats made for no project, which hear of all. `elsewhere`: the chats that write only in another project (`{lane, title, role, film}`). `unknown_keys`: `{times, last}`, the calls with a token cut0 never made, counted and nothing more. No token or any part of one. See [Connect an agent](../how-to/connect-an-agent.md#a-chat-whose-key-is-refused). |
| `/api/board/told?project=` | Who has heard the owner's decisions: `decisions`, the newest 50, each `{event, id, kind, time, heard, not_yet}`. `heard`: `{lane, time, how, helpers}`, `how` being `start`, `turn`, `step`, `woken` or `asked`, or null when only helpers of the chat heard it, `helpers` how many. `not_yet`: `{lane, hears}`, `at its next turn`, `cut0 wakes it` or `when it asks cut0`. `chats`: `{lane, hooks, by_itself, last_told, wakes, most_a_day, woken_today, waiting}`, `hooks` being whether its hooks are on now, `by_itself` whether it hears without asking: they are, or its program asked within a day. |
| `/api/board/lanes`, `/api/board/lanes/<lane>` | Lane profiles: scopes, budget, active part (`work`, either assigned via `scene_work` or agent-reported via `lane_checkpoint` with `reported: true` and `scene_name`), and the model a lane declared; one profile with its recent calls. `<lane>` is URL-decoded before validation (supporting `claude-code:<session>[.<agent>]`) and may be `cut0:revoked`, which holds what revoked heads read (see [Retention](../explanation/activity.md#retention)). |
| `/api/board/asks?project=&lane=&role=&scene=&status=&limit=` | Owner asks sent to the film's connected agents (`ask_agent`), open or answered, with answering lane, exact answering `model` (from the call or lane profile), and linked branch/post reference. `answers` holds every answer in order (`by`, `time`, `ref`, `text`, `model`, and `found_by_cut0` when cut0 closed the ask because a version plays the shot again). An ask for a shot back carries `shot_back`: `clip`, `in_s`, `out_s`, `what`, `state` (`gone` or `shortened`), `check` for a kept shot, `stood` (`version`, `label`, `shot`, `of`), `lost_in` (`version`, `label`, `shot` that cuts it short, `after_shot`: the number of the shot it goes after, 0 for the start), `why`, `why_of` (`shot`, `version` or `owner`) and `line`. `status` is `open`, `answered`, `all` (both) or `taken_back`. |
| `/api/board/agents`, `/api/board/agents/<role>` | The roster of agent roles (including each lane's assigned or checkpoint-reported active `work` and `scenes`); one role's history. |
| `/api/board/claude-code`, `/api/board/claude-code/sessions?folder=` | Claude Code folders and their sessions. Each folder has `has_path`: true when cut0 knows where that folder is on this Mac (learned from the folder's own session lines while it is on), false when it does not. The path itself is in neither read. See [where a folder is](../how-to/claude-code-sessions.md#where-a-folder-is). |
| `/api/board/work-folders?project=` | The work folders the owner turned on: `folders` (each with `on`, `project`, `maker`, and `claude_code_folder`: the Claude Code name its path gives when `/api/board/claude-code` lists a folder of that name, else null), `versions` (every version found: `file`, `part`, `version`, `branch`, `by`, `shots`, `missing`, `unusable`, `whys`, `line`, `fcp`, `revisions`, `preview`, `refused` when cut0 plays it from its movie only, and what changed since the version before: `before`, `whys_carried`, `new`, `same`, `adjusted`, `trimmed`, `moved`, `removed`, `liked`, `lost_liked`, `removed_shots`, `lost_liked_shots`; its `titles`, `pieces` (each with `found`), `meant`, `titles_changed` and `pieces_changed`; and the two checks made with no call, `edit_table` and `movie_checks`; and `movie_compare`, its movie against the movie of the version before: `status`, `line`, `before` and `counts`), `no_why` (how many versions have no why on any shot, written or carried), and `problems` (each folder that cannot be looked through, with `file: null`, a plain `reason` and `kind`: `gone`, or `truncated` when some of it was not looked at; each file that looks like a version and cannot be used, with an `id` and a plain `reason`; and, with `warning: true`, each version in which a shot with a `liked` in the version before was removed or trimmed, each edit table that is missing or has findings (`check: "edit table"`), one line for each kind of thing the checks on a movie found (`check: "movie"`, with `kind` and `count`), and one for each kind of thing a movie shows against the movie before that its file does not say, or that its file says and the movie does not show (`check: "movie compare"`)). See [Follow a work folder](../how-to/work-folders.md). |
| `/api/board/deliver?project=` | How the [film file](../how-to/film-file.md) of a project stands: `status`, `line`, `progress` and `doing` while it is made, `film` (its file, its `parts` with where each starts, `sound`, `check`, `again`, `since`), `phone` and `settings`. |
| `/api/board/deliver/file?project=` | The film file itself, as a download, whole or by range; `phone=1` gives the phone copy. 404 when none was made, or it was moved or changed. |
| `/api/board/shots?project=&version=` | The shots of a version, a part or the film in order. For a version followed from a work folder: the shots as its file gives them, each with `what`, `why`, `method`, `join` and `peak_s` (null where the file gives none), a piece cut0 does not have or a shot the file does not say enough about marked `missing` with a `missing_line` (the latter also `unusable`), a clip found under another type of file than the one named with a `clip_line` that says both, its times from the part's start (`part_in_s`), from the version's first shot (`film_in_s`) and in its movie (`movie_in_s`) when the file's `rec` frames place the shots (`placed_by`, `fps`, `fps_from`, `start_s`, `end_s`, `preview_from_s`, `rec_line`), else from `in` and `out` with no film times from the first shot with no length on, `whys` (how many shots say why), each shot's `change` against the version before (`new`, `same`, `trimmed`, `moved`) with `was`, a why or a `liked` (the agent's report that the owner said he liked the shot) carried from an earlier version with `why_from` or `liked_from`, the counts, `before`, `removed_shots` and `lost_liked_shots`, each shot's `transition_out`, `scale`, `speed` and `reframe` with `adjusted` when one differs from the version before, the version's `titles`, `pieces`, `meant`, `titles_changed`, `pieces_changed`, `edit_table` and `movie_checks`, `movie_compare` (its movie against the movie of the version before, here with every pair of stretches and the words of the two files), and `line`, the version's own line (`summary` is the count in words). For any version, `keeps` and each shot's `owner_kept`: see [What a version breaks of what the owner keeps](#what-a-version-breaks-of-what-the-owner-keeps). Every shot that uses an editing technique cut0 can measure carries `techniques`, the version `techniques` (`counts`, `whole`) and, when it was made from another, `techniques_changed`: see [Techniques](techniques.md). |
| `/api/board/shots/against?project=&part=` | Each version of a part against what the part plays in the film. `in_film`: the version the owner picked, or null; `film`: how many shots the film has there and how long they are. For each of `versions`: its `shots` and `duration_s`; `picture`, the moment the Film screen shows of it (`shot`, `clip`, `at_s`, `out_s`): the first shot that stands where the film plays another one, then the first whose range differs, else its first shot, a shot another version before it shows already giving way to the next that differs; and `against` (null for the one in the film): `shots` and `duration_s` more or fewer, how many shots are `new`, `gone`, `moved` or `trimmed`, `same_pictures`, `sound` (whether the sound differs) and `music` (`at_s` where a song comes in otherwise than in the film, `other` for another song, `none` for no song). `sound` and `music` are null when cut0 does not know them or they are the same |
| `/api/board/claude-code/session?session=<id>` | One followed Claude Code session: its lanes and its task list now. See [One followed session](#one-followed-session). |
| `/api/board/runs`, `/api/board/runs/<run>?after=<id>` | Runs (optional list filters `?thread=&scene=&version=&mode=`; each summary carries `scene`, `thread`, `branch`, `version`, `model`, `reply_line`, `clip`, validated `suggest`, `duration_ms`, `steps_ms`, `starts_at`, `held`, and `parked_reason` / `parked_rulings` when auto-start parked a conflicting plan), and one run's plan, reply (with exact `model`, option `direction`, `suggest`, and revealed `why`), answer (`{text, model}`), version, work (with per-read/change `time` and `ms`), `subagents`, `running` calls in flight (with `elapsed_ms`), and `steps` (with `started`, `ended`, `duration_ms`, `at_ms`, `parent_lane`, `parent_call`, `use_id`/`parent_use`, craft `concept` id, and exact rational `film_range`, including minted child lanes in global id order). |
| `/api/board/this-mac` | How much of this Mac heavy work may take: `{mac: {cores, memory_gb}, limits: {<limit>: {value, usual, set, least, most}}}` for `jobs_at_once`, `job_memory_gb`, `job_minutes` and `free_memory_gb`: the number that holds, what cut0 works out itself, whether the owner set it, and its range. See [Keep heavy work inside limits](../how-to/limit-heavy-work.md). |
| `/api/board/run-cost?project=` | Whose account a run goes on, with which program and up to how much, and what runs really cost so far. See [The money limit of a run](runs.md#the-money-limit-of-a-run). |
| `/api/board/batches?project=`, `/api/board/batches/<id>` | Unattended batches and `since_seen` counts for a project; one batch's morning digest with headline counts, `status`, `stop_reason`, `elapsed_s`, `reported_cost_usd`, `ready_versions[]` grouped by scene (with `direction`, blind-audition `why` gated until picked or revealed, still/preview readiness, and `run_url`), `waiting_on_owner[]` (standing no conflicts with exact `ruling`, open `scene_proposal`s, `version_state.held`, open questions, and pending picks/plans), `failures[]`, and per-task replay timeline with compact milestone summaries and `run` links. |
| `/api/board/story?project=&scene=` | The film as a tree of scenes, the threads across them, each scene's choices and versions, and who works where. A `part` is refused with the fix to send `scene`. See [Story read](story.md). |
| `/api/board/scene?project=&scene=` | One scene's cut laid out as ranges. See [Story read](story.md#the-first-cut). |
| `/api/board/film?project=` | The projects of the newest Final Cut read, and which cut0 suggests as the film's sections, with the `film` op that would choose them. |
| `/api/board/compare?project=&a=&b=` | Exact A/B diff between any two project refs (`a` and `b`: branch `b<n>`, export `x<n>`, scene `sc<n>` or `film`, or library sequence `a<hex>`): side summaries (blind-audition `why` gated until picked, revealed or authored by the caller), exact rational and frame deltas (`duration_delta`, `clips_added`, `clips_removed`, `clips_reordered`, `clips_trimmed`), pacing (`shot_count`, `avg_shot_s`), beat alignment (`beat_alignment`) and loudness deltas (`loudness_delta_lu`). `techniques`: the counts of both (`a`, `b`) and `changes`, the shots of both that differ in one, each with a `line` (see [Techniques](techniques.md)). |
| `/api/board/explain?project=&version=&compare_to=&clip=` | Authoritative glass-box film explanation read (memoized by log head hash): film premise (`null` when unstated, never fabricated), ordered `arc` of parts with role/line, methods joined to plain-English craft definitions from `concepts`, pick reason with explicit `reason_status` (`"stated" \| "hidden" \| "missing"` respecting blind audition), owner notes/decisions answered, owner verdict in their own words, structured `changed_since_last` diff against the prior version (added/removed/reordered parts, changed methods, newly answered owner notes, critic delta), and strict `{text, by: {kind, lane?, role?, name?}, at}` provenance on every sentence. Pass `&clip=<item>` or use `/api/board/explain/clip?project=&version=&clip=` for on-demand placed-clip detail (clip role from range facts/claims, answered notes, reference clip/metric, linked craft concepts). Each method carries `measured`: true when cut0 found it in the version itself (with `count` and the `first` place), false when only an agent says so. |
| `/api/board/explain/clip?project=&version=&clip=` | On-demand placed-clip detail for one clip item inside a project or version: clip role, owner notes it answers, reference clip/metric it draws from, and linked craft concepts with strict provenance. |
| `/api/board/facts?project=&asset=&kind=&label=&q=&source=&checked=&from_s=&to_s=&analyzer=&version=&run=&include_history=&include_measured=&limit=` | Unified Range Fact Memory search (memoized by log head hash) querying both stored hash-chained open-vocabulary `range_facts` and derived time-ranged measured facts (`vision_label`, `camera_motion`, `motion_level`, `motion_stutter`, `loudness_level`, `audio_clipping`, `visual_quality`, `shot_change`, `shot_framing`, `speech_silence`, `sound_event`, `face_appearance`, `moment`, `speech`, `music_section`, `music_mark`, `music_phrase`, `music_entry`, `music_ending`, and text-free `lyric_line` slots) in one canonical `cut0://range/<asset>/<in>-<out>` shape, each carrying `raw` numeric measurements and `analyzer: {name, tool, version, run}` provenance. Pass `include_history=true` and `run=<rN>` to read historical re-run observations without discarding earlier runs. |
| `/api/board/speech?project=&q=&asset=&speaker=&limit=` | Structured catalogue-wide speech search (memoized by log head hash) returning matching asset, exact word-level `[match_in_s, match_out_s]`, `matched_words`, unnamed `speaker` turn (`speaker-1`, ...), and context `snippet`. |
| `/api/board/notes?project=&scene=&status=` | Time-anchored owner notes with explicit `open` / `answered` lifecycle (`status`: `open`, `answered`, or `all`, memoized by log head hash), grouped per part in film order with canonical whole-film `pin`, `answered_by` / `latest_answer` version linkage, `verified` flag, and `owner_state` (verify/reopen). |
| `/api/board/continuity?project=&scene=&version=&loudness_lu=` | Deterministic local craft and continuity checks over a project, one `scene` subtree, or a specific `version` (`b<n>`, `x<n>`, `sc<n>`, `a<hex>`): `duplicate_footage` (with `clip_used_twice` alias parity), `flash_frames` (< 4 frames), primary-storyline `gaps`, `loudness_jumps` / `join_level_jump` above `loudness_lu` (default `8` LU, including primary audio and song joins), `adjacent_same_moment`, `weak_drop_pick`, `song_fade_cut`, `song_mid_phrase_cut`, `clipped_before_payoff`, `camera_clash` (recognizing J/L-cut split-edit sound bridges), `placeholder_done`, `mid_word_cut`, `unducked_music`, opt-in `outside_group_face` (only when `vision.faces: true`), structured `song_joins[]` (outgoing state, bridge kind, incoming entry), unified `findings[]` with canonical whole-film `pin: {film_s, part, clip, source_s, song}` on every finding, and `beat_sync`. |
| `/api/board/findings?project=&check=&offset=&limit=` | The film's checks a check at a time, for Review. Without `check`: `checks`, each check that ran with how many it found, and `fine`, how many the owner said are fine as they are. With `check`: a page of its findings in the order of the film (`limit` up to 200), each as the whole read gives it and with its `mark` (for the owner act `finding_fine`); the first page also says where every one of them stands (`places`, `parts`). `check=fine` lists those he said are fine. A clip whose shots share a moment is one finding with all its places in `ranges`. |
| `/api/board/moments?project=&from=&to=&max_s=&in_film=&sort=&limit=` | Action-peak moments ranked by climax score (motion, loudness, sound laughter/excitement, faces/people, speech) plus verified range facts (avoiding `dead_range` and lifting `payoff`/`peak`), with date, duration, and film-use filtering. |
| `/api/board/resolve?project=&sequence=&t=` | Exact timecode resolver (`t` in seconds or `HH:MM:SS:FF`) over a sequence, branch, export, scene, or `film`, returning the clip, source range, project row, scene, and version. |
| `/api/board/references?project=&asset=&version=` | Measured editing metrics for project reference videos (shot-length percentiles, beat-cut share, song-change style, opening and ending profiles) with optional numeric comparison against `version`. |
| `/api/board/critic?project=&version=&reference=` | Critic review of a version against craft checks (blocking `duplicate_footage` / `clip_used_twice`, `adjacent_same_moment`, `weak_drop_pick`, `song_fade_cut`, `song_mid_phrase_cut`, `join_level_jump`, `clipped_before_payoff`, `camera_clash`, `placeholder_done`, `mid_word_cut`, `unducked_music`, opt-in `outside_group_face`; advisory `unanswered_owner_note` for open owner notes) and measured project references, returning `verdict` (`"pass"` or `"hold"`), blocking/advisory counts, findings with canonical whole-film `pin`, `song_joins[]`, and hold reason. |
| `/api/board/faces?project=&version=&end_s=` | Opt-in local unnamed face clusters (`person-1..N`, numbered by how much of the footage they are in when they are first found; from then on a number stays with the faces it was given to, whatever footage comes in, and is never given to somebody else: two that are one have the lower of theirs, and of one that is two, the one with most of the faces keeps it and the other has a new one after all there were; gated on project setting `vision.faces: true`, with the `name` the owner gave) for checking whether everyone appears in a version and who is held in the final `end_s` seconds; each video cluster carries a strict `sample_still` (`of.in` and `of.out` as numeric seconds, accepted directly by `POST /api/board/stills`) and sibling `sample_box`. With `clip=` (and `at_s=`) or `person=` in place of `version` and `end_s`: who is in that clip and where else they are, as in [`cut0://faces`](mcp.md#addresses). |
| `/api/board/presence?project=&version=&scene=` | Seconds on screen of each person, place and thing: in the film, each part, each version, and the footage not used. Counted from what plays: a clip laid over another hides it when it fills the picture, a slowed shot counts for as long as it plays, a photo or a held frame for as long as it stands. A version followed from a file is counted shot by shot, so a list of shots that is not cut yet counts too. `nobody_s` and `nobody_at_end_s`: how long nobody is seen, and how long at the very end. `only_likely_s` on a person: how much of their time is in clips where it is only likely that it is them. `not_known_s`: seconds cut0 cannot speak for (a clip it has not, or has not looked at). `shots_without_length`: shots of a list it could not place. `names_open`: names that an older cut0 kept without the face they were given to, which are on nobody until they are given again with `name_person`. `spoken`: who and what is said in what plays, and how often. `who_is`: the few in the most footage who have no name yet. With `version`: that version also under `version`, with `before`: the one it was made from, else the one before it in its part, what changed beside it, and the same in plain `lines`. |
| `/api/board/assemble?project=&song=&from=&to=&reference=&max_s=&in_film=&target_shot_s=&start_s=&end_s=&limit=&speech_aware=&split_edits=&split_s=&duck_music=&duck_db=` | Deterministic beat-locked rough-cut assembly pairing ranked climax moments to song beats, downbeats, `music.phrase` starts, `music.entry` clean entry points, `music.ending` natural endings, drops/lifts/accents, verified `payoff`/`dead_range` range facts, and optional reference pacing, with speech-pause-aware cutting (`speech_aware`, default `true`), J/L-cut split edits (`split_edits`, default `true`; `split_s` 0.2 to 2.0 s, default `0.5`), and ramped music ducking under dialogue (`duck_music`, default `true`; `duck_db` -36 to -1 dB, default `-12`), returning a shot plan, `ducks[]`, and a multi-lane `cut_list` ready for `export_fcpxml`. |
| `/api/board/doctor` | What this Mac has and lacks for cut0, for the way this daemon was started: the list `cut0 doctor --json` prints ([Command line](cli.md#doctor)). Names, folders and steps, never a key or a token. Kept for 30 seconds. |
| `/api/board/passkeys` | The enrolled passkeys, never their fingerprints or codes. |
| `/api/board/taste?project=&version=` | The taste read: findings of the owner's taste checks that reach the work and of lanes' open check proposals for it, each with `standing`, `check` or `proposal`, `level` and `condition`; `rules` lists what was measured, with the proposal's quoted words on the board only. Empty with no check and no proposal. |
| `/api/board/history?project=&part=` | A part's versions in order (part: its scene id, key or name), each with `line`, `time`, `parent`, `state`, `changed` (against its parent, by `compareVersions`: `line`, counts of clips added, removed, reordered and trimmed, and the lists), `verdict`, `export`, `result` (the measurement of what it plays now, below), `states_measured` and, on a version he picked whose file changed since, `as_picked` (below). See [Versions measured](#versions-measured-against-the-owners-rules). |
| `/api/board/acts?project=&kind=&before=&limit=` | What the owner did on the film, as `cut0://acts/<project>` gives it to agents ([MCP](mcp.md#addresses)), with nothing left out. |
| `/api/board/learning?project=&rule=` | Does it get better: per standing rule of the owner's that reaches the work, `since`, `versions_measured`, `versions_broke`, `series` (each measured state in order with its `breaks`) and `parts` (per part, how many shots broke it in each version since he gave it, in time order, with `too_few` under three versions); `notes_again` (what he said more than once: `times`, `when`, `words`); with `rule`, that one check with each version, as `cut0://learning/<project>` has it; `measured` (records, versions, `with_no_rule`); `said_again` (`count`, `by_day`, `items`: each suggestion of a lane, ruling of the owner's or precedent of his whose words name a measure, recorded for a measure while a rule for it already stood, with `quote`, `time`, `kind` and `rule`). Plain counts: no score, no model call. |
| `/api/board/techniques?project=` | Where each editing technique stands: `film` and `other`, each a list of `{concept, count, places}`. See [Techniques](techniques.md#where-each-stands-in-the-film). |
| `/api/board/identities`, `/api/board/levels?project=`, `/api/board/skills`, `/api/board/concepts[?project=]` | Identities, a work's levels, the owner's skills, and all editing concepts (`{concepts}`, enriched with `measured_count` and `measured_examples` from real project ranges when `project` is supplied). |
| `/api/board/guides?project=&version=` | A project's guides, or those of one version (`x<n>`), each step with its fade. A run's version whose guide was not made is made again first, at most once a minute. |
| `/api/board/base?project=`, `/api/board/base/folder` | A project's newest base of each timeline, newest first; the folders cut0 looks in, with how many files each took and how many it refused or could not read. |
| `/api/board/keeps?project=` | What the owner keeps in a film: `kept_shots` (each with `id`, `clip`, `in_s`, `out_s`, `scene`, `scene_name`, `what` it is, his `text`, `from` the version and shot it was kept from, `broken_in`, the versions that lose it now, of the newest of each part and those the film plays, and `in_film`, [whether the film holds it](#what-a-version-breaks-of-what-the-owner-keeps)) and `locked_parts` (each with `id`, `scene`, `scene_name`, `version`, `version_label`, `shots`, `text`, `changed_in`, the same of the versions that change it, and `in_film`, whether the film plays it as locked). Let go or unlock one with its `id`. |
| `/api/board/checks?project=`, `/api/board/suggestions?project=` | The owner's checks; rules or checks the board may offer the owner. |
| `/api/board/rules?project=` | The owner's rules that reach the work, one entry a rule however many records hold it: `text` (`exact` true when they are his words), `said` (the words of his it rests on, when they are others), `suggested` (`by`, the role it came from) or `passed_on`, `time`, `reach`, `checked` (each measure with what it `says` and whether it is read on `versions` or `exports`; empty when nothing checks it), `clashes` (the other rules of his, or platform facts, that `/api/board/levels` lists as clashing with it here and that cannot hold beside it as they are, each with `text` and `reach`; never settled), `broken` (per version, the film's first: `label`, `part`, `breaks`, `shots`, `in_film` when the film has it now: the version he picked for its scene, or the newest where none is picked; a version he picked whose file was saved again since is measured on the shots the film plays, and what its file breaks as it is now is an entry of its own, not in the film, with `changed_since`), `kept` and `unread` (counts of versions), `acts` (what he did that the suggestion he took rested on, as far as it stands: `act`, `count`) with `lengths` for a rule about a shot's length (`shots`, `shortest_s`, `longest_s` of those he kept and asked back), `over_versions` (what broke it in the first version and in the newest, over the parts with three versions or more: `then`, `now`, `of`, `parts`, `line`; or `too_few`), `before` (its earlier words, numbers and reach, each `until` when) and `aside` (the reason, when he set it aside here). `broken_in_film` counts, per `reach`, the film's `shots` and `versions` that break its rules, a shot once however many rules it breaks. `suggested` lists what waits for his answer, the one waiting longest first, each with `from` (`check`, `lift` or `said`), `quote` (his words, null unless they are on record as his), `acts` (what he did that it rests on: `act`, `count`; one that rests on acts alone waits only while three of them stand, and a kept shot stands while the film or a version holds it) with the same `lengths`, `by` (null when no role is known), `why` and the `clashes` taking it would make. |
| `/api/board/rules/one?project=&rule=` | One rule, or one suggestion, by id, with the `shots` that broke it (up to 60: `version`, `label`, `part`, `in_film`, `changed_since` as above, `shot`, `clip`, `in_s`, `out_s`, `at_s`), and for a suggestion what it `would` catch in the film as it stands and, when it rests on what he did, the shots he `acted` on, each with its `act`. |
| `/api/board/rules/reading?project=&text=&rule=` | How words would be measured (`checked`), the rules they would clash with (`clashes`) and what they `would` catch, with the `shots`, before anything is written. `rule` is the rule or suggestion the words stand in for, if any. |
| `/api/board/rules/waiting?project=` | Whether a suggestion waits for the owner: `waiting` (how many), `since` and `next`, the first of them as `/api/board/rules` gives a suggestion. |
| `/api/board/said?project=` | What the owner said about the film in words, newest first, each saying once: `id`, `how` (`ask`, `note`, `answer`, `comment`, `words`, or `pick`: said as the owner picked the version it names), `text`, `time`, `part` (a part's id, `film` for the whole film, null where a `post` says its own place or the clip plays in no part), and where it has them `version`, `shot` (`clip`, `in_s`, `out_s`: what played where the version stood as he spoke, or the shot he named), `question` (what he answered) and `post`. A verdict on a version, the words given with it and the owner's rules are not in it: they stand with the version and in `/api/board/rules`. |
| `/api/board/heard?project=` | What the person typed in followed chats where heard is on, newest first (at most 500): each record's `id`, `time`, `session`, `text` (redacted; `truncated` and `chars` past 8000 characters), `about` (`{version, label, scene, guess}` or null), `dropped` (the time) in place of the text for one the owner dropped, and `cited_by` (the rule suggestions and rulings naming it, each with `quote_verified`); with `kept`, `dropped`, counts per `days` and per `versions`. |
| `/api/board/shown?shown=` | What a chat showed with `show_footage`, with each clip's times, reason, words and loud moments, and what to play it with. The page a chat's address opens reads it. |
| `/api/board/frames-sent?project=` | How many still pictures agents got with `look_at_frames` today and in all, the limits, and the newest 50 sends: the clip, the times, how many, and to which chat. |
| `/api/board/preview/<id>`, `/api/board/previews?project=` | One preview with a URL on the board's origin, signed with the owner session, that expires in an hour; a project's newest previews. |

### Versions measured against the owner's rules

Every version is measured when it appears or changes, by any path: an agent's `propose`, the owner's
`version` op, a version a work folder or a Final Cut library read brings in. It runs the owner's
standing checks that reach the work: taste measures shot by shot, the others over the version's
shots as ranges. Each state of a version (a fingerprint of what it plays: its ranges, the length of
each asset they name, and a Final Cut project's newest timeline) gets one record, a daemon event
`version_result`: `branch`, `scene`, `state`, `shots`, `version_time`, `rule_count`,
`breaks`, `line`, and `rules`, each with `check`, `measure`, `level`, `says`, `breaks`, `shots` (shot
indexes) and, for range measures, `unmeasured` (`shots` is null when no rule reaches the work: nothing was laid out). The same state measured again writes nothing; a
version no rule reaches gets a record with `rule_count: 0`, so "not measured" (no record) and
"nothing to measure" differ. A rule taken later is measured as it is taken on the newest version of
each part it reaches. That is the one case of a second record for a state: it names the rules it
added in `late`, and reads then give it for that state. Older versions are left as they were, and
the next state of any version is measured against every rule. The owner's `finish` reply for an op
that made or changed a version carries `measured` and, when a rule is broken, `warnings` (advisory,
never a refusal), as `propose` does for agents. For a version followed from a work folder the state
also covers the shots its file gives: saved again, it is measured on the shots it has now, against
every rule. Put back to what it said before, it has the record already made of that state.

A version the owner picked and whose file was saved again since goes on playing in the film as it was
picked, so its record is not what the film breaks. The reads that give the record (`/api/board/history`,
`cut0://history/<project>/<part>`, `newest_version` in `brief`) then add `as_picked`: `rule_count`,
`breaks` and `broke` of the shots the film plays, measured as it is read, with `changed_since` and a
`line`. It covers the owner's rules, not the shots and parts the owner keeps.

### What the owner said of a version that changed since

A version followed from a work folder, or of a Final Cut project, can come to play something else
after the owner judged it. A read that shows his `verdict`, his `pick`, an option he turned down, the
version a kept shot is `from` or a locked part then adds `changed_since` (`at`, `line`) beside it, and
leaves it out when nothing changed. A part that plays such a pick has it in `plays`, with `plays`:
`as picked` (a followed version goes on playing what he picked) or `as it is now` (a Final Cut
project). See [Follow a work folder](../how-to/work-folders.md#what-you-said-of-an-earlier-save).
Beside what breaks a rule (`/api/board/rules`, `as_picked`) the `line` says "changed since you picked
it": there it is the pick that is meant, and nothing else on the page says so.

### What a version breaks of what the owner keeps

The shots the owner keeps and the parts he locked ([Keep a shot, lock a part](../how-to/keep-and-lock.md))
are checked in the same record, one entry in `rules` each: `shot.kept` with `kept`, and `part.locked`
with `locked`, both with a `line`. The record holds ids, ranges and counts only: never his words or a
file name.

The version's own read (`/api/board/shots`, and `cut0://branch/<id>` for agents) and its option in
the film read (`/api/board/story`) carry `keeps`, worked out as they are read, so a keep let go is
gone from it at once. It is null (left out of an option) when nothing he keeps reaches the version.

| Field | Meaning |
| --- | --- |
| `covered`, `kept` | How many kept shots reach the version, and how many it holds. |
| `broken` | Each kept shot it does not hold: `check` (the keep's id), `clip`, `in_s`, `out_s`, `what` it is, his `text`, `state` (`gone` or `shortened`), `shot` (the shot that still plays some of it), `held` (the range it plays of it), `lost_s`, `lost_start_s`, `lost_end_s`, `other_shots` (shots that play another moment of the clip), `replaced_by` (`shot`, `clip`, `in_s`, `out_s`: the one shot that stands between its old neighbours, or null), `stood` (`version` and `shot` where it stood) and `line`. |
| `locked` | Each lock on its part: `check`, `scene`, `scene_name`, `version` (as it stands in), `version_label`, `text`, `changes` (0 for none, null when cut0 cannot read the shots), `trimmed`, `moved`, `removed`, `added`, `adjusted`, `shots` (each `shot`, `change` and the locked shot it `was`; the first 50), `lost` (locked shots it left out) and `line`. |
| `line` | All of it in words. |

An agent reads the same with numbers alone for the version's other shots (`replaced_by` has `shot`,
`lost` has `was`), his private words withheld, and a clip the owner holds not named.

In `/api/board/shots` a shot that holds a kept range also carries `owner_kept`, the ids of those keeps.

A kept range is whole when one shot plays all of it, to within a frame; shots of the clip that run on
from each other count as one. A keep or lock reaches the versions of its part and of the parts around
it. A version of a part inside it (every part, for a shot kept anywhere in the film) is asked for the
shot only when that part held it as it was kept, or since, and the film plays it in no other part.
Versions made before the keep or lock are left alone, except the newest of each part and the one the
film plays.

The film plays the version the owner picked of each part, or the newest where none is picked. One
picked before its file was saved again plays as it was picked, so a shot that only the file has now is
not in the film, and one that only the file lost still is. In `/api/board/keeps` and in `brief`,
`in_film` says it of each kept shot (whether the film holds it whole) and of each locked part (whether
it plays as it was locked): null when the film plays nothing there, or when cut0 cannot tell.

The lane that made a version hears of what it breaks in `warnings` on the call that made it and in its
inbox (`keep_broken`: `branch`, `label`, `scene`, `broken`, `locked`, `line`), by whatever path the
version changed. Nothing is refused.

### One followed session

`GET /api/board/claude-code/session?session=<id>` gives, for one session the Claude Code connector
followed, what the board needs to show it in one read. 422 (`session`) for an id of another shape,
404 for a session cut0 never followed and never kept a step of.

```json
{
  "time": "2026-03-16T14:02:10.000Z",
  "session": "5f5f5f5f-0000-4000-8000-00000000005f",
  "folder": "-synthetic-work-alpha", "on": true, "project": "film", "full_text": false,
  "lanes": [
    { "lane": "claude-code:5f5f5f5f", "agent": null, "title": null, "type": null, "finished": null,
      "steps": 5, "first": "2026-03-16T13:01:02.000Z", "last": "2026-03-16T13:58:40.000Z",
      "line": "Trim the drive", "in_flight": [{ "tool": "Bash", "line": "Render the cut", "since": "2026-03-16T14:01:55.000Z" }] },
    { "lane": "claude-code:5f5f5f5f.fa11fa11", "agent": "fa11fa11fa11fa11", "title": "Find the cuts", "type": "Explore",
      "finished": false, "steps": 1, "first": "2026-03-16T13:20:00.000Z", "last": "2026-03-16T13:20:00.000Z",
      "line": "Listed files matching \"src/**\"", "in_flight": [] }
  ],
  "plan": {
    "time": "2026-03-16T13:58:40.000Z", "intro": "Cutting the reel",
    "items": [
      { "text": "Lay out the scenes", "status": "completed" },
      { "text": null, "status": "completed" },
      { "text": "Pick the music", "status": "in_progress" }
    ]
  }
}
```

- `lanes`: the session's own lane first, then each subagent's by its first step. `agent`, `title`
  (the description its parent gave it) and `type` are null for the session's own lane. `finished`
  is what the subagent's `meta.json` says, else whether its parent's call has its result, else
  null. `steps`, `first` and `last` count the rows kept (after any retention); `line` is the plain
  line of its last step; `in_flight` its calls still waiting for a result, newest first.
- `plan`: the session's task list as it stands now, or null when it has none, folded in order from
  the task-list calls of the session's own lane that did not fail (`TodoWrite`, and any tool whose
  name ends in `update_plan`): a full list (`todos` or `items`) replaces it; then `done` completes
  those items and `start` starts one (both 1-based), and `advance: true` completes the one in
  progress and starts the next pending. `time` is when it last changed; `intro` is `update_plan`'s,
  null for `TodoWrite`. An item's `text` is null where its words were withheld (too long, or a row
  kept before the words were kept); a `TodoWrite` item also has `active`, its `activeForm`, when kept.

The owner's stream sends the same for the sessions followed now as its `followed` state.

## Media routes (board origin)

| Route | What it serves |
| --- | --- |
| `/media/asset/<id>/file`, `/media/asset/<id>/poster` | An asset's playable file (its proxy, or the source when a browser plays it as it is) and its poster. |
| `/media/post/<id>/<n>`, `/media/post/<id>/<n>/poster` | A post's media item. |
| `/media/preview/...` | Preview files. |
| `/media/still/...` | First frames (stills), each planned again when served, so a hold added since is never shown from an older file. |

Media URLs carry an expiry an hour on and a signature of the path and the expiry made with the
owner's session (`?exp=&sig=`), or the request carries the session. A URL past its expiry is
refused with 401; the board's state gives fresh ones. Files are served with Range support, only from the folders cut0 serves, and only after the
opened file is checked to be inside them. Held media is never served.

## Board page

`GET /` serves the board page, and `GET /<file>` its other files, from the folder `src/board`. The
page trades the link's code for the session and reads the board with it. Only the kinds of file a
page is made of (`.html`, `.css`, `.js`, `.mjs`, `.json`, `.svg`, `.png`, `.woff2`, `.ico`) are
served, only from inside the folder after links are followed, and never a dotfile or a file in a dot
folder, as asked for or as a link resolves; anything else is 404. `cut0 serve --board <dir>` serves
another page's files from a folder instead; cut0 will not start when that folder is, holds or sits in
its data, key, footage or notes folders, or holds the home folder. A request for the
board on `127.0.0.1` or `[::1]` is redirected to `localhost`, the origin a passkey is bound to.
