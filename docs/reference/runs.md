# Runs

An Ask or Agent run is a child process of the daemon: the installed Claude Code CLI, headless, with
cut0's MCP tools only. See [Start Ask and Agent runs](../how-to/runs.md) for the owner's side.

## Lanes, teams and tokens

- Each run is a lane of its own, `run-<n>`, its agent id, with a display name such as "Agent 4".
- Runs for one request share a team, with a title from the owner's words.
- Each phase has a token minted for it alone, scoped to the phase (Ask and plan: `read`; making the
  change: `read`, `propose`, `export`) and restricted to that phase's tool allowlist (Ask and plan:
  `find`, `read`, `brief`; make: those plus `propose`, `export_fcpxml`), enforced by the door on
  both HTTP and MCP (`tools/list` and `tools/call`). It expires a minute after the phase's time
  limit, and is revoked when the phase ends.
- One phase runs at a time. Ask runs and plans stop after 5 minutes, making a change after 15.
- A run started with `scene` or `thread` (with its `project`) works there: for a story thread
  (`th<n>`) or scene (`sc<n>`), the lane is given that scene or thread, the request carries a
  `Scene:` or `Thread:` line, and the agent reads the whole film but the door refuses its writes
  outside that work. See [Story records](../explanation/story-records.md#the-film-as-scenes).
- An Ask run (`mode: "ask"`) also participates in a conversation thread: when started without a
  story `thread`, cut0 assigns a conversation thread id (`ask-<n>`) and returns `thread`, `scene`,
  `branch`, and `version` in the `202` response. Passing `thread` (such as an earlier `ask-<n>` or
  caller-supplied thread id) continues that Ask thread in the same project, inheriting `scene` and
  `version`/`branch` when omitted and injecting earlier turns (question, reply, clip, and suggested
  act) into the prompt after `Request:` (capped at 12 turns / 12 KiB, scrubbed). Cross-project
  continuation is refused (403).
- `POST /api/owner/run` accepts `version` referencing either a branch (`b<n>`) or an export (`x<n>`)
  in the project (as well as `branch` for `b<n>`). Ask runs surface the anchored `version` (and
  `branch` when `b<n>`) on both `/api/board/runs` and `/api/board/runs/<run>`, and `GET
  /api/board/runs` supports optional query filters `?thread=`, `?scene=`, `?version=`, and
  `?mode=`.
- When open owner notes exist for the project or scoped scene (respecting `share.private`,
  Fireworks D-only class caps, and holds), cut0 appends an `Open owner notes to answer` section
  (with note id, part, whole-film pin time, and scrubbed note text) to `promptFor()` for Ask, plan,
  and make phases so the agent knows which note ids to declare in `answers_notes`.
- An Ask reply can include an optional `Act: <label> | <json>` (or `Act: <json>` / `Suggest: <json>`)
  line naming one validated owner action (`pick`, `note`, `hold`, `release`, `setting`, `scene`,
  `branch_state`, `version_state`, `run`). cut0 validates the op against its project and target
  records, scrubs the fields, and exposes it as `suggest` (`{op, label, target, body}`) on both
  `GET /api/board/runs` and `GET /api/board/runs/<run>` (alongside `reply_line` and `clip` on the
  runs summary). For unpicked two-version Agent runs, `suggest` stays withheld until pick or reveal.

## Versions a run makes

- The number of versions is a field of the plan, `plan.versions`. cut0 reads it from the agent's
  line `Versions: <n>`: a line of its own among the plan's own lines (no more than the plan's two
  lines before it), one number as a digit or a word, not indented, quoted or in a code block. With no
  such line, a number it cannot read, or two lines that disagree, it is 1. The line is kept apart
  from the plan's two lines.
- The owner sets the number at go, `versions` (a whole number from 1 to `run.versions_max`, 4 by
  default); without it the plan's number holds, also when the owner changed the plan's words.
  `run_go` records `versions`, `versions_by` (`owner` or `plan`), `versions_max` and `exports`, the
  number the run may export (the number, under `run.versions_max`). The run view shows it in
  `plan.versions` once the owner agreed.
- The make phase's token carries that number (`budget.exports`). An export past it is refused (409,
  field `budget`, code `versions-made`), and so is a dry run then. A refused export and a dry run
  write nothing and are not counted.
- A run that had an export refused by its count does not end done on the agent's word: it ends
  `incomplete` (reason `versions`, with `written`, `allowed` and `refused`), and its line, shown as
  the reply, says how many versions were written of the number the plan allowed and that a run
  started again with more versions set at go makes more: cut0's sentence alone. The agent's own line
  is kept as `reply.agent_line`. A run that ends `incomplete` with versions written gets a Final Cut
  Pro guide for each (`guide` for the last, and `guides` with each version's when there are more).
- An export that plays what one the run made already plays, that one laid again at this export's
  sequence rate and compared frame by frame, its sound within a sequence frame (see
  [Why a no holds](../explanation/story-records.md#why-a-no-holds)), is not another version: it is
  refused (409, field `ranges`, code `same-version`, naming the export it repeats) and uses none. So
  the same clips at another sequence rate, or a clip cut in two, are the same version. Outside a
  run, the same ranges may be exported again.
- A run's exports are made one at a time: the count, the checks, the write and the record of one
  export end before the next begins, so exports sent at once each take their own place in the count.
- An export's file exists only with its record: it is written under a hidden name, recorded, then
  put in place. After a crash between the two, the next start removes a hidden file that has no
  record and puts in place one that has.
- When the owner downloads an export via `GET /api/board/export/<id>`, the daemon records its first
  download time (`export_download`). Run summaries carry `version_downloaded` (and `downloaded` on
  each option when options exist), and `GET /api/board/runs/<run>` carries `downloaded` on
  `reply.version` and `reply.options[]` (null until downloaded).
- Each option in a run's reply and summary carries `direction` (from `Direction:`, `Direction A:`,
  or `Direction B:` in the agent's final reply, trimmed and capped to 8 words, or null). Option
  reasons (`why`) remain hidden until the owner picks a version or reveals `run:<run>`.
- When the project setting `run.start_after_s` is greater than 0, a run entering `status: "planned"`
  persists `starts_at` (ISO timestamp) on `run_plan` and starts its make phase automatically after
  that delay using the plan and `plan.versions` as written, without altering the plan or allowing
  any standing no. If the daemon restarts while a plan is unheld and `starts_at` has not expired,
  `recover()` re-arms the timer automatically; held or expired plans stay waiting on the owner. If
  the plan already conflicts with a standing no (`rulings.list.length > 0`) that has not been
  allowed for the run, `autoGo()` clears `starts_at` and parks the plan waiting on the owner
  (`held: true`, `parked_reason: "ruling-conflict"`, `parked_rulings: [...]`) rather than starting
  into a guaranteed 409. `POST /api/owner/run/hold` with `{"run": "<id>"}` (owner board origin and
  session) cancels the timer and keeps the plan waiting (`held: true`, `starts_at: null`), refusing
  (409) if the run is not in `status: "planned"`. `starts_at`, `held`, and `parked_reason` appear
  on `/api/board/runs` and `/api/board/runs/<run>`.
- When `run.keep_awake` is `true` for a project (default `false`), or when an active batch opts in
  with `policy.keep_awake: true`, cut0 spawns `/usr/bin/caffeinate -i -s -w <pid>` only while runs
  or an active batch are running, releasing it immediately via `SIGTERM` on idle or daemon stop.

## The money limit of a run

- The limit is the setting `run.cost_max_usd` (whole dollars, 1 to 100; 5 until it is set), or
  `cost_max_usd` given for that run at its start or its go. It covers the plan and the change together.
  `run_start` and `run_go` record it as `limit_usd` (`limit_by: "run"` when it was given at the start).
- Each phase gets `--max-budget-usd` with what is left: the limit, less what the plan reported
  (`cost_usd`), rounded down to a cent. With nothing left the go is refused (409, field `cost_max_usd`),
  nothing starts, and the plan still waits. A higher limit for that run goes with the go.
- A phase that did not say what it cost counts as all it was given, unless its program ended before it
  said anything at all, which costs nothing. A plan like that leaves nothing of
  the run's limit, so the change starts only with a higher one.
- Once a passkey is enrolled, `POST /api/owner/run` takes no `cost_max_usd` above the project's limit (401,
  code `passkey-required`): the session alone would raise it. The acts `run_go` and `run_again` are signed.
- cut0 adds up what the program reports (`total_cost_usd`). A run that the program ends for its budget
  (`error_max_budget_usd`), or that reports more than its limit and has not finished, ends `incomplete`
  with the reason `cost`, `spent_usd` and `limit_usd`, and its versions are kept, each with its Final Cut
  Pro guide. An answer or a change that was finished counts as done, also over the limit. Between two
  reports cut0 sees no cost.
- A summary and a run's view carry `cost_usd` (null, with `cost_known: false`, when a phase did not say it,
  as one stopped on its way) and `limit_usd`, and for a run ended by its limit `stopped_by: "cost"` and
  `again`: `op`, the owner's act that asks the same again in the same team or talk with a higher limit
  (`run_again`), `to` and `body`, the same as a request without a passkey, `least_usd` and `most_usd`.
  The body names that run (`again`), so it starts a run only where the act would: sent twice, the second is
  refused (409), also after the act. It is a new run: cut0 keeps no session of the agent (`--no-session-persistence`).
  While the new run goes, and once it ended well or by its own limit, a second `run_again` is refused and names
  it, and the first run's view has no `again`. When the new one failed, was stopped or was declined, the first
  can be asked again.
- A batch counts such a task as done when it left versions, and otherwise as failed (reason `cost`). It
  does not try it again. Against its own `max_cost_usd` it counts a run that did not say its cost as all that
  run was given, and says so in `cost_not_known` (`runs`, `counts_usd`), beside `reported_cost_usd`.
  That limit stops new runs and is not a hard limit: the runs already going end by their own limits, so a
  batch can cost more than its limit by what they spend.
- `GET /api/board/run-cost?project=` (the owner's session) gives, before a run:

  | Field | What it is |
  | --- | --- |
  | `limit` | `usd`, the limit now; `by`, `"owner"` when it was set, else `"cut0"`; `setting`, `default_usd`, `min_usd`, `max_usd`. |
  | `can_start`, `why` | Whether a run can start, and when not, why in one line. |
  | `paid` | `account` (`"Claude"`, `"Fireworks"`, or null for another program), `program`, `limit_usd`, `line`, the same in words, and `short`, one line for the board. The reply to a started run has it too, and a waiting plan has it as `plan.paid`, with `spent_usd` and `left_usd`, and with `go_usd`, the higher limit to agree with, once nothing is left. In the example film it is `free: true`, with a line and no account, program or limit. |
  | `so_far` | What the ended runs of all projects cost, as their program reported it: `runs`, `middle_usd`, `highest_usd`, and the same for `ask` and `agent` alone. Null while there is none. |
  | `not_known` | How many ended runs did not say what they cost. They are in none of those figures. |

## Unattended batches

- The owner op `batch` (`start`, `pause`, `resume`, `stop`, signed with a passkey once enrolled)
  queues an ordered, dependency-aware list of scoped runs (`bt<event>`) with hard ceilings
  (`max_runs`, `max_minutes`, `stop_at`, `max_cost_usd`, `max_versions`,
  `max_consecutive_failures`, `max_retries`, `min_free_gb`) and policy (`auto_go`,
  `park_on_ruling_conflict`, `prerender`, `keep_awake`, `on_battery`).
- Tasks execute sequentially (concurrency 1) in dependency order (`after[]`). Before every task,
  cut0 checks disk space (`statfs`), battery state (`pmset -g batt` when `on_battery: "pause"`),
  and every cumulative ceiling. Transient provider `turn` failures (`429`, `502`, `503`, `529`)
  retry up to `max_retries` with bounded exponential backoff. Standing no conflicts, ruling
  conflicts, and held or missing inputs park a task as `blocked` naming exact `ruling` or `held`
  reasons and advance immediately to independent tasks; dependent tasks cascade-skip naming their
  unmet dependency.
- All batch and task state is written through the hash-chained event log (`batch` and
  `batch_state`), surviving daemon restarts and `rebuildViews()` without re-running completed tasks
  or duplicating exports. When a task exports versions and `policy.prerender` is `true`, cut0
  enqueues background-QoS still and audition preview renders through `previews` without bypassing
  holds or owner-QoS priority. Read the morning digest at `GET /api/board/batches?project=<id>` and
  `GET /api/board/batches/<id>`, and advance the per-project watermark with `POST /api/board/seen`.

## Standing noes

- Every token of a run works in the run's project alone (`budget.project`): a call naming another
  project is refused (403, field `project`); `find`, `brief`, `frame_lookup` and `preview` with no
  project use the run's; a read (`read`, `/api/read`, MCP `resources/read`) of another project or of
  a record of one is answered as a read of one that does not exist (404, field `uri`, the same
  words), and `cut0://projects` and `/api/status` list the run's project alone. A tool, route, MCP
  method or kind of address that cut0's table of what a run's token gets does not open is refused.
  See [Why a no holds](../explanation/story-records.md#why-a-no-holds) for what it still reads.
- An export that breaks a standing no is refused before anything is written (409, code
  `standing-no`, with `ruling`, the no's id, and `field`, the range that breaks it, or `ranges` for
  a whole version), unless the owner allowed that no for this run. The refusal names the no by id
  and nothing more. The recorded refusal in the activity log (`calls.refusal.problems[]`) and on
  the run view's step (`steps[].refusal`) preserves `code` and `ruling` (and `rulings` when more
  than one standing no was broken).
- After three exports of a run refused for standing noes, dry runs included, the run ends
  `incomplete` (reason `standing-noes`, with `rulings`, the noes, and `refused`) and asks the owner.
  The refusals say so.
- The plan keeps `rulings`, the standing noes it goes against as cut0 works them out from its words,
  at most 20 (those named first), and `rulings_more`, how many more: each with `ruling`, `how`
  (`named`: the plan names its id; `range`: a range the plan names overlaps the no's subject;
  `asset`: the plan names the clip of a check made from the no), `enforced` (whether cut0 can hold it
  at export), `standing`, `allowed` (for this run) and, for one cut0 holds that stands and is not
  allowed, `allow`: the owner action that would allow it for this run.
- The make phase's prompt names, by id, the noes the owner allowed for the run.

## The command

The agent is `claude`, or the program `cut0 serve --agent <program>` names; `--agent-model
<name>` picks its model. Only `cut0 serve` has that default, and not with its data folder in a temp
folder or when a test started it: there a run is refused (409, field `agent`) until a program is named,
so a trial film never spends anyone's money. cut0 says at its start which program it uses. The request goes in on stdin, never on the command line. The token is in
an MCP config file (mode 600) in the run's folder, deleted when the run ends.

```sh
claude -p --output-format stream-json --verbose \
  --mcp-config <run folder>/mcp.json --strict-mcp-config \
  --tools "" --allowedTools mcp__cut0__find,mcp__cut0__read,mcp__cut0__brief \
  --permission-mode dontAsk --permission-prompts none \
  --restricted --no-session-persistence --disable-slash-commands \
  --system-prompt "<cut0's instructions for the phase>" [--model <name>] --max-budget-usd <what is left>
```

Making a change adds `mcp__cut0__propose,mcp__cut0__export_fcpxml` to the allowed tools. These
flags are checked against `claude --help` of Claude Code 2.1.346.

## Environment

The child gets only `HOME`, `USER`, `LOGNAME`, `PATH`, `SHELL`, the locale, `TMPDIR`, `TZ`,
`ANTHROPIC_API_KEY` and `CLAUDE_CONFIG_DIR` from the daemon's environment, plus
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. On the default route it never gets
`ANTHROPIC_BASE_URL`. On the Fireworks route (below) it also gets:

| Variable | Value |
| --- | --- |
| `ANTHROPIC_BASE_URL` | `https://api.fireworks.ai/inference` |
| `ANTHROPIC_CUSTOM_HEADERS` | `X-Fireworks-Api-Key: <key>` |

and its Anthropic credentials are as [Credentials on the Fireworks route](#credentials-on-the-fireworks-route)
says.

### Credentials on the Fireworks route

A run on the Fireworks route carries no Anthropic credential of any kind, so only models hosted by
Fireworks serve its turns:

- `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` and `AWS_BEARER_TOKEN_BEDROCK` are left out of its
  environment, and so is the daemon's own `ANTHROPIC_AUTH_TOKEN`.
- `ANTHROPIC_AUTH_TOKEN` is set to `cut0-routed-run`, a fixed placeholder and no secret: it only
  gets the CLI past its own check for a login, and no service takes it as a credential.
- `CLAUDE_CONFIG_DIR` is an empty folder of the run's own, inside the run's folder and removed with
  it, so the CLI finds no login.
- Claude Code's managed settings must not supply one: any of those variables, or `apiKeyHelper`,
  `awsAuthRefresh` or `awsCredentialExport`, keeps the run from starting (named, never its value).
  Nor may they move where the CLI looks for a login: `CLAUDE_CONFIG_DIR`, `HOME` or
  `XDG_CONFIG_HOME` in their `env` keeps the run from starting too, so the run's own empty folder
  always wins.
- When Auto picks a model that needs a Claude login, the route cannot serve that turn. A turn that
  ends in an error ends the run failed (reason `turn`, with `api_status` when the error gives
  one): the CLI's own API error message, a text that is an "API Error", a result that is one, or a
  result marked `is_error` as a success. Its line is "the Fireworks route could not serve a turn
  (status 529). Run it again, or use the default route.", and for status 401 or 403 it adds that
  Auto likely picked a model that needs a Claude login. Nothing of the error's text is kept, as an
  answer or as the agent's words; running it again usually works. On the default route these
  streams end as any other run does.

## Checks on the agent

- The CLI's first event lists every cut0 tool the token's scopes offer. The run may call only the
  allowed ones, and its "ready" step counts those.
- If that first event lists any tool beyond cut0's (other than the CLI's own MCP resource and tool
  search tools), or says it could not connect to cut0, the run ends before it does any work.
- One real run of Claude Code 2.1.346 on synthetic clips showed the stream in the shape the runner
  reads, no built-in tools in that first event, and each phase's token revoked as the phase ended.

## Provider

Each run records where its model calls go (`provider` in the run and in its ready step): the host
of `ANTHROPIC_BASE_URL`, or Bedrock, Vertex or Foundry, from Claude Code's managed settings
(`/Library/Application Support/ClaudeCode/managed-settings.json`) or the child's environment, else
Anthropic's API; and what the stream's first event says (`served_by_anthropic`, the name of the
key's source, marked `reported_by_child: true` and `reported_note: "reported by the child"` since
cut0 cannot independently verify the child's stream claim). Never the URL's other parts or a key.
When the managed settings or the child's environment set a proxy (`HTTPS_PROXY`, `HTTP_PROXY`), the
record has `proxy: true`; the calls go through it on either route, as Claude Code does.

Since the child's environment drops `ANTHROPIC_BASE_URL` and `--restricted` ignores the user's
settings files, routing set in `~/.claude/settings.json` does not reach a run. Managed settings do.
The owner setting `run.provider` refuses to start a run whose calls would go elsewhere (409), and
ends one whose first event says so.

## Route

The owner setting `run.route` picks where a project's runs send their model calls: `"anthropic"`
(the default, as above) or `"fireworks"`, through Fireworks' Anthropic-compatible endpoint with
Nexus Auto. What it carries of Anthropic's credentials is in
[Credentials on the Fireworks route](#credentials-on-the-fireworks-route).

- The key is best kept in the file `fireworks.key` in the key folder, owned by the daemon's user
  and readable by that user alone (mode 600 or 400). cut0 opens it once at start and checks the
  open file. A file it cannot read, one that is not a regular file, one of another user, one
  others can read, or one over 1 KB (read no further) is no key, and runs on the route are refused
  with that fix; the daemon starts all the same.
- `CUT0_FIREWORKS_KEY` in the daemon's environment wins over the file; blank, it counts as unset.
  The daemon takes it out of its environment once read, so no child it starts inherits it, but the
  process listing of the same user still shows the environment the daemon started with for as long
  as it runs.
- A key is 20 to 200 letters, digits, `_`, `.` and `-`; any other value counts as no key.
- The key reaches only the child, as the header above. cut0 blanks it as `[secret]` in every
  string of the agent's stream events and in its error output before the runner reads them, in
  every text the activity log is given, for every column of every row, and in every log line.
  Each text is blanked before anything cuts it to a column's length, so no part of the key is
  kept either. A call whose arguments or client name carry it is refused (a tool, a resource read,
  a token, an import), and the refusal does not repeat it. The owner's own text that carries it,
  in any owner action, is refused with "a key cut0 keeps secret was in the text, so it was not
  saved", the same whatever part held it. So it is not written to the event log, the activity
  log, a run's folder, a refusal, a log line or the live stream. An encoded form of the key
  (base64, other letter case, split across fields or lines) is not recognised; the key is in the
  agent's environment only and is never given to the model.
- The run's token reads class D alone, whatever any project shares and whatever the settings
  become while the run goes: transcript lines and private records are withheld from it as from an
  agent of a project that shares nothing.
- The model is `auto` unless the request (`model`) or `--agent-model` names one.
- The provider record has `route` (`"anthropic"` or `"fireworks"`) and, on this route, the host
  `api.fireworks.ai`. Each run keeps the model that served each turn (`models` in its plan and end
  steps, from each assistant event's `message.model`). A run in the list and in its own view has
  `served` once its agent has started, in plain words: where its model calls went and which models
  served its turns, such as `"Fireworks, DeepSeek V4.1 Flash and GLM 5.3"`, or the model it started
  with when no turn named one, such as `"Fireworks, model auto"`. The start step's line ends
  "through Fireworks".
- A run on this route is refused before any agent starts (409, field `route`, no token minted)
  when the daemon has no usable key, when the project's `run.provider` is `"anthropic"`, when the
  project has `share.speech` or `share.private` on, or when Claude Code's managed settings would
  send its calls elsewhere (a base URL or a Bedrock, Vertex or Foundry switch) or supply a
  credential [Credentials on the Fireworks route](#credentials-on-the-fireworks-route) rules out. A
  managed proxy is not refused; the record notes it.
- Making a change checks again, so a setting changed after the plan applies to the make phase. A
  make phase goes to Fireworks only if its plan was made there: a run planned on the default route,
  where its plan could read class P, is refused at the owner's yes once the project is on
  Fireworks (409, field `route`), and is started again to plan it on Fireworks. A run planned on
  Fireworks may be made on the default route.

## Steps

Every step goes into the activity log as it happens, each with a plain line made by a template
from the tool and its arguments (`src/activity-lines.mjs`), never by a model: the start, what the
agent was given, the agent's own words before each tool call (its stated intent), each tool call
with the records it changed and the media and time ranges it touched, any call it tried that never
reached the door (recorded as declined on an error result, or with `status: null`, `unseen: true`,
`reason: "not seen by cut0"`, and a line ending `(not seen by cut0)` when no door row matches), the
plan, the owner's yes or pick, the answer, and the end with its status and
the new version.

A phase keeps its first 500 tool calls as steps, each with its stated intent; every `tool_use`
event counts toward that limit even if its id repeats without a result. Past 500 it only counts
them (the end's `phase_steps`), drops the words before them, and one line says so. Past 2,000 tool
calls in a phase, or if the child writes a stdout line over 8 MiB, cut0 kills the child and fails
the run cleanly; stdout JSON lines nested past 64 levels are skipped as garbled, and buffered
intent text before a call is capped at the last 64 KiB. A tool call named
like one of the runner's own rows (`run_...`) is kept as `agent:<name>`.

Each step returned by `GET /api/board/runs/<run>` carries timing and sub-agent linkage:

- `started` and `ended` as ISO timestamps (`started <= ended`), plus `duration_ms` (step elapsed
  milliseconds) and `at_ms` (milliseconds elapsed since run start). Run summaries also carry
  `duration_ms` and `steps_ms` (sum of step durations), and `work.reads[]` / `work.changes[]` carry
  `time` and `ms`.
- `parent_lane`: null for the root run's own steps, the run's lane for stream-json sub-agent steps
  carrying `parent_tool_use_id`, or the minter's lane for steps of a child lane minted under the
  run.
- `parent_call`: the spawning activity call id when recorded (the parent tool call's step id for a
  stream-json sub-agent, or the `token_mint` call id for a minted child lane), or null while the
  parent call is still in flight or unrecorded.
- `use_id` and `parent_use` when present on stream-json tool and intent steps.
- `concept`: the id of a known concept in `concepts` (`src/concepts.json`) when the step names or
  performs that craft move (from a created `step.technique`, a created `concept_link.to`, or an
  `export_fcpxml` split edit resolving `j-cut` or `l-cut`), or null.
- `film_range`: the exact rational range touched by the step (`{in, out, in_s, out_s}` with exact
  rational strings `in` and `out`), or null.

Steps from the run and every child lane minted under it are returned together in global activity
call id order, paged with `?after=<id>`. The run read also includes:

- `subagents`: a list summarizing both stream-json `parent_use` groups and minted child lanes, each
  `{id, lane, parent_lane, parent_call, parent_use, tool, name, started, ended, status, steps}`.
- `running`: the tool calls in flight while the run is live (empty when not live), each
  `{use_id, tool, line, started, ended, elapsed_ms, lane, parent_lane, parent_use, parent_call}`
  with `ended: null`.

A run that ends with a new version also gets a guide: the steps to make that version by hand in
Final Cut Pro, from the newest version before the run (or from an empty project), in its commands
and inspector controls with their guide pages. The end's line says so, as in "Finished with a new
version; with a guide to make it in Final Cut Pro", and its arguments carry the guide's id as
`guide`. A run that ends with versions to choose from gets the guide of the version the owner
picks, from the same base, and the pick's line says so the same way. The steps are worked out on
a thread of their own, so the daemon goes on answering meanwhile; the run keeps its place until its
guide is made, and a new run asked for meanwhile is refused with how long that takes at most. There
are at most 2 such threads at once, each with at most 256 MB of heap, and at most 16 more guides
waiting their turn. A version gets no
guide when its file is gone or changed since cut0 wrote it, when its steps take longer than 10 s
to work out (waiting for a thread included), when 16 guides already wait, when its thread runs out
of heap or stops, or when the daemon stops first. Then the line says that cut0 could not make it,
and its arguments carry `guides_not_made`. The owner's read of that version's guides
(`GET /api/board/guides?project=<id>&version=<x>`) makes it again, at most once a minute, and
answers with it once made. A version with more to work out than cut0 takes on for one guide still
gets one, whose pitfall says so. See
[Final Cut Pro](../explanation/final-cut-pro.md#show-me-how).

## What leaves the Mac

A run sends the request and whatever the door gives the agent to the model's provider, as any
agent lane does: measurements and ids, and transcript lines only when the owner has turned on
`share.speech`. On the Fireworks route the same goes to Fireworks, except class P: the run's
token reads class D alone.
