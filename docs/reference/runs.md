# Runs

An Ask or Agent run is a child process of the daemon: the installed Claude Code CLI, headless, with
cut0's MCP tools only. See [Start Ask and Agent runs](../how-to/runs.md) for the owner's side.

## Lanes, teams and tokens

- Each run is a lane of its own, `run-<n>`, its agent id, with a display name such as "Agent 4".
- Runs for one request share a team, with a title from the owner's words.
- Each phase has a token minted for it alone, scoped to the phase (Ask and plan: `read`; making the
  change: `read`, `propose`, `export`), expiring a minute after the phase's time limit, and
  revoked when the phase ends.
- One phase runs at a time. Ask runs and plans stop after 5 minutes, making a change after 15.

## The command

The agent is `claude`, or the program `cut0 serve --agent <program>` names; `--agent-model
<name>` picks its model. The request goes in on stdin, never on the command line. The token is in
an MCP config file (mode 600) in the run's folder, deleted when the run ends.

```sh
claude -p --output-format stream-json --verbose \
  --mcp-config <run folder>/mcp.json --strict-mcp-config \
  --tools "" --allowedTools mcp__cut0__find,mcp__cut0__read,mcp__cut0__brief \
  --permission-mode dontAsk --permission-prompts none \
  --restricted --no-session-persistence --disable-slash-commands \
  --system-prompt "<cut0's instructions for the phase>" [--model <name>] [--max-budget-usd <n>]
```

Making a change adds `mcp__cut0__propose,mcp__cut0__export_fcpxml` to the allowed tools. These
flags are checked against `claude --help` of Claude Code 2.1.346.

## Environment

The child gets only `HOME`, `USER`, `LOGNAME`, `PATH`, `SHELL`, the locale, `TMPDIR`, `TZ`,
`ANTHROPIC_API_KEY` and `CLAUDE_CONFIG_DIR` from the daemon's environment, plus
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. It never gets `ANTHROPIC_BASE_URL`.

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
key's source). Never the URL's other parts or a key.

Since the child's environment drops `ANTHROPIC_BASE_URL` and `--restricted` ignores the user's
settings files, routing set in `~/.claude/settings.json` does not reach a run. Managed settings do.
The owner setting `run.provider` refuses to start a run whose calls would go elsewhere (409), and
ends one whose first event says so.

## Steps

Every step goes into the activity log as it happens, each with a plain line made by a template
from the tool and its arguments (`src/activity-lines.mjs`), never by a model: the start, what the
agent was given, the agent's own words before each tool call (its stated intent), each tool call
with the records it changed and the media and time ranges it touched, any call it tried that never
reached the door, the plan, the owner's yes or pick, the answer, and the end with its status and
the new version.

A phase keeps its first 500 tool calls as steps, each with its stated intent; past them it only
counts them (the end's `phase_steps`), drops the words before them, and one line says so. A tool call named like one of the runner's own rows
(`run_...`) is kept as `agent:<name>`.

A run that ends with a new version also gets a guide: the steps to make that version by hand in
Final Cut Pro, from the newest version before the run (or from an empty project), in its commands
and inspector controls with their guide pages. The end's line names it, as in "Finished with a new
version x5 after 7 steps; how to make it in Final Cut Pro: guide g3", and its arguments carry it
as `guide`. A run that ends with versions to choose from gets the guide of the version the owner
picks, from the same base, and the pick's line names it the same way. The steps are worked out on
a thread of their own, so the daemon goes on answering meanwhile. A version whose file changed
since cut0 wrote it, or whose steps take longer than 10 s to work out, gets no guide: the line says
that cut0 could not make it, and its arguments carry `guides_not_made`. See
[Final Cut Pro](../explanation/final-cut-pro.md#show-me-how).

## What leaves the Mac

A run sends the request and whatever the door gives the agent to the model's provider, as any
agent lane does: measurements and ids, and transcript lines only when the owner has turned on
`share.speech`.
