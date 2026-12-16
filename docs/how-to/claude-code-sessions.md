# Follow Claude Code sessions

cut0 can read Claude Code session transcripts into its activity log, read only. It is off until
the owner turns a folder on. See [The activity log](../explanation/activity.md) for what each call
records.

## Turn a folder on

Claude Code keeps one folder per working folder under `~/.claude/projects`. Turning one on is an
owner action (through `POST /api/owner/begin` and `/finish`):

```json
{ "op": "connector", "folder": "<name>", "on": true, "project": "<id>" }
```

`project` is optional and files the folder's sessions under a project. From then on each session
written to in the day before, or at any time after, is followed from its start as it grows, and so
are its subagents' transcripts.

`"on": false` turns the folder off. What a transcript wrote while its folder was off is never
read, also once the folder is on again.

## Keep one session's text

By default the file contents, prompts and outputs in a session's tool calls are kept as their size
and SHA-256. To keep one session's text instead, still with secrets and paths taken out:

```json
{ "op": "connector", "session": "<id>", "full_text": true }
```

`"full_text": false` goes back to sizes and hashes.

## Choose where transcripts are read from

These are options of `cut0 serve`:

- `--claude-projects <dir>` names another place than `~/.claude/projects`.
- `--claude-skip <dir>` names a working folder whose sessions are never read. The folders Claude
  Code keeps for cut0's own data folder, where cut0 runs agents itself, are never read.

## See what is followed

The board reads `GET /api/board/claude-code` for the folders, and
`GET /api/board/claude-code/sessions?folder=<name>` for a folder's sessions and the calls still
waiting for a result. For one session, `GET /api/board/claude-code/session?session=<id>` gives its lanes
(with each subagent's title and whether it finished) and its task list as it stands now; the owner's
stream sends the same for the sessions followed now as its `followed` state.
