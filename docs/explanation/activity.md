# The activity log

The owner can see what every agent did: each call, what it changed, and on which media. The
activity log keeps it, outside the event log's hash chain. Rows are only ever added.

## Door calls

Every door and MCP call is one row: the lane, the tool, the arguments (paths, tokens and class N
records blanked), a summary of the result, any refusal, the records it wrote or changed, its
duration and its time.

A row is small: arguments over 8 KiB are kept as their size, SHA-256 and first 2,000 characters,
and a refusal as its first 20 problems and how many more there were.

A call counts against its lane's calls a minute, and against its minting tree's (see
[Connect an agent](../how-to/connect-an-agent.md#set-a-budget)), before anything of it is kept,
refused or not. A call over either budget is refused (429) and is not a row: the lane profile counts
such calls (`over_budget`, since cut0 started, with the time of the last one).

The owner reads it on the board by lane, time or record; a "now" view shows each lane's last call
and checkpoint and the calls in flight; lane profiles show scopes, budget and the model a lane
declared at `lane_resume` or when its token was minted.

## Plain lines

Each step has a plain line made by a fixed template from the tool and its arguments
(`src/activity-lines.mjs`), never by a model. The same templates serve door calls, Claude Code
sessions and Ask and Agent runs, so one call reads the same wherever it came from.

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
