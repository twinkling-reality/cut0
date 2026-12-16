# The activity log

The owner can see what every agent did: each call, what it changed, and on which media. The
activity log keeps it, outside the event log's hash chain. Only the retention below removes a row
or cuts its arguments; nothing else changes one.

## Door calls

Every door and MCP call is one row: the lane, the tool, the arguments (paths, tokens and class N
records blanked), a summary of the result, any refusal, the records it wrote or changed, its
duration and its time.

A row is small: arguments over 8 KiB are kept as their size, SHA-256 and first 2,000 characters,
and a refusal as its first 20 problems and how many more there were.

A call counts against its lane's calls a minute, and against its minting tree's (see
[Retention](#retention)), before anything of it is kept, refused or not. A call over either budget
is refused (429) and is not a row: the lane profile counts such calls (`over_budget`, since cut0
started, with the time of the last one).

The owner reads it on the board by lane, time or record; a "now" view shows each lane's last call
and checkpoint and the calls in flight; lane profiles show scopes, budget and the model a lane
declared at `lane_resume` or when its token was minted.

## Retention

Each lane keeps its own share of the log: `activity_bytes` in its newest token's budget, 64 MiB
unless that gives less, and never under 64 KiB. A lane with no token of its own, such as a
connector's, has the default share. A lane's prunes and kept reads count in what it holds; a row
counts the bytes of its arguments, result, refusal, client, lane, way in and tool name, and 100
more.

A lane the lead, cut0 or a connector made heads a minting tree: every lane minted under it, and
under those in turn, live or revoked, is in its tree. A tree holds at most its head's share in all,
makes at most its head's calls a minute in all, and mints at most 60 lanes an hour (see
[Connect an agent](../how-to/connect-an-agent.md)). So minting lanes, flooding them and revoking
them in turn holds no more than one share.

The whole log holds at most 256 MiB. Only a lane over its share, a tree over its head's, or the
log over its total is pruned, so however much other lanes hold, a quiet lane under them keeps all
its rows.

What is over is pruned to 90 percent of its share or total: a lane on its own; a tree's revoked
lanes first, the one revoked longest ago first, then its other lanes, the largest first. For the
whole log, the revoked lanes of every tree go first, the one revoked longest ago first; then the
largest trees, each only down to the next largest, so no tree is pruned below another that holds
more; and the lead's lane and the owner's own Claude Code sessions only once every other tree is
down to them. Every main session of Claude Code in a folder the owner follows counts as the owner's
own; its subagents' lanes do not. Each lane is pruned oldest first, in this order:

1. its refused calls that wrote nothing;
2. then the arguments of its oldest rows, cut to their size and SHA-256 (the row keeps its tool,
   time, status, result summary and records);
3. then its oldest rows, whole.

So that no call waits long on what is over, each call does a part of it that takes about 15 ms,
sized from how long the part of the call before took (at most 200 rows pruned or 800 weighted units
of prunes and kept reads folded, with each kept read weighted by `ceil(bytes / 128)`, and at most
twice the call before), and later calls do the rest. When the waiting set grows, the next fold
starts from at most `min(lastFoldUnits, 200)` units, so a first fold of costly multi-range reads
stays fast even after cheap folds.

The runner's rows that hold a run's state (`run_start`, `run_ready`, `run_plan`, `run_go`,
`run_answer`, `run_end` and `run_pick`, one or two of each a run) say among other things whether its
reasons still wait for the owner's pick: no prune cuts or removes them, and they count in no share
and not in the total. Each run is one the owner started, and its state rows hold a few KiB (about
3 KiB for an Ask run and 6 KiB for an Agent run in cut0's tests). Only the runner writes them: a
tool call of the run's agent with a name like theirs is kept as `agent:<name>`, a step like any
other. The rest of a run's lane, with at most 500 steps a phase, is pruned as any other.

A read that succeeded is kept as a read of the asset or range it returned; a refused one read
nothing. Before a row goes, the assets it read are kept: one kept read for each asset a lane read,
whether it read it whole, at most 16 of its ranges (the closest joined), how many calls and when,
so what each lane saw stays known whatever it reads after and whatever its share. A lane profile
lists them (`pruned.reads`), and the calls listed by an asset add the kept reads of it
(`pruned_reads`). Kept reads are bounded by the library, not by the share: a lane that read every
asset of a library of 350 holds about 120 KiB of them, and of 3,500 about 1.2 MiB. When its kept
reads alone fill a lane's share, it keeps only its newest row.

Each prune is kept as a row of its own (the lane, its kind, the newest id it reached, how many rows
and bytes, and its heir), and the database refuses every other change: a row goes, or has its
arguments cut, only when a prune of its lane and kind covers it, never the newest row, and not
before the assets it read are kept; the records and links of a call go only once its row is gone;
a kept read only grows. A lane keeps one prune of each kind: each holds the counts of the one
before, which then goes. A prune or kept read names its heir, the lane's tree head, or
`cut0:revoked` for a head. A revoked lane with no rows left but the runner's state gives its prunes
and kept reads to its heir: one prune of each kind and one kept read an asset there hold them all,
and each kept read names the first 8 lanes folded into it (`folded`) and how many there were
(`folded_count`). So what a tree saw stays known by its head, and however many revoked heads there
are, what they read stays known by `cut0:revoked` in one kept read an asset. A lane profile shows
its share, what it holds, its tree's head, share and holding (`tree`), and what was pruned
(`pruned`); the owner opens `cut0:revoked` on the board like any lane.

Pruning touches only the activity log. The event log, with every claim, post, checkpoint, token and
hold, stays whole and hash chained: what a pruned call wrote is still there, without the row that
said which call wrote it. A connector does not add a pruned call again, as the key of each call it
kept stays.

## Plain lines

Each step has a plain line made by a fixed template from the tool and its arguments
(`src/activity-lines.mjs`), never by a model. The same templates serve door calls, Claude Code
sessions and Ask and Agent runs, so one call reads the same wherever it came from. A line is written
for the owner: it counts nothing, names no project and no id, and calls what cut0 keeps by the
owner's words (Proposed a finding, Read a version, Read a stretch of a clip). A line is one line of
at most 200 characters; text quoted from the arguments has no control, direction or zero-width
characters, and no cut leaves half of a character.

A Claude Code step that says what it does in its own words reads in them: a Bash call's
`description`, or any tool's `action_summary` (the computer-use steps that click and pick menus
carry one), with secrets and paths taken out, on one line. A background command still says it runs
in the background, and how the step ended still follows. A step without such words, and a call to
cut0's own tools, reads as its template says.

## Redaction

What the log keeps of a call has secrets and paths taken out, and long text kept as its size and
SHA-256 (`src/redact.mjs`). A path in a field that names a file is kept as its extension and a tag
that is the same for the same file.

## Claude Code sessions

cut0 can follow Claude Code session transcripts, read only, once the owner turns a folder of
`~/.claude/projects` on. Each tool call becomes one call in the log, in an external lane
`claude-code:<first 8 of the session id>`, and `.<agent>` for a subagent. It records:

- the tool and its input, with secrets and paths taken out, and file contents, prompts and long
  text as their size and SHA-256;
- the output's size and SHA-256, and how it ended (an exit code, declined, interrupted);
- its time, duration, turn and model;
- its plain line.

The prompts, the agent's own text and its thinking are never read into the log. The owner can keep
one session's text instead of its hashes, still with secrets and paths taken out.

A session's task list is the one text kept by default, as it is the owner's view of how far the
session is: the words of each item of `TodoWrite` (`content` and `activeForm`) and of any tool whose
name ends in `update_plan` (each item's `content`) are kept as text when they are at most 200
characters once secrets and paths are taken out; longer ones stay their size and SHA-256. Statuses
are kept as before. Nothing else changes: prompts, file contents, outputs, the agent's own text
and its thinking are withheld exactly as before, and rows kept before this keep their hashes.

Each row says who made the call: the session as its team, and a subagent by its id with its type,
description, model, spawn depth and whether it finished, taken from `agent-<id>.meta.json` beside
its transcript when there is one (never its prompt or prefix file), else from its parent's call.
Calls still waiting for their result show as running.

A call to cut0's own tools is linked to the door's row of the same call: both rows are kept, each
shows the other, and the activity list shows the call once.

Nothing under the projects folder is written, and links are not followed. A replaced or shortened
transcript is read again from its start, a restart goes on where it stopped, and each call is kept
once, by its tool call id. Off means off: what a transcript wrote while its folder was off is never
read, also once the folder is on again. The folders Claude Code keeps for cut0's own data folder,
where cut0 runs agents itself, are never read, nor is a folder named with `--claude-skip`.

See [Follow Claude Code sessions](../how-to/claude-code-sessions.md).

## Runs

Every step of an Ask or Agent run goes into the log as it happens, linked to the door's row of its
call, with the run's agent and team. See [Runs](../reference/runs.md#steps).

## Live

The board follows the log as rows are added, with each agent's calls in flight, through one stream.
See [Live activity](live-activity.md).
