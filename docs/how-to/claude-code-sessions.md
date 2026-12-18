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

## Keep what the person types (heard)

Off for every folder until the owner turns it on, and off again with `"heard": false`:

```json
{ "op": "connector", "folder": "<name>", "heard": true }
```

What is kept, and only while heard and the folder are both on: each message the person typed in
the folder's main sessions, from each session's start (also sessions older than a day), as one
heard record with its project (the folder's), session, time and text, and the newest version of
the project that existed then, marked as a guess. Only the typed text: no pictures, no tool
results, no agent text, no subagent prompts, no system or command wrappers. Secrets and paths are
taken out, and a message is cut at 8000 characters (marked `truncated`). A folder with no project
keeps nothing until it has one. What was typed while the folder or heard was off, after it was
first on, is never kept. With heard off, nothing the person types is kept as words, apart from a
session's title as before (its own title, or a short redacted start of its first prompt).

The owner reads them at `GET /api/board/heard?project=<id>`, drops one with
`{"op": "heard", "id": "hd12", "drop": true}` (the text goes, with no copy left in any file of
the data folder; a marker stays, and it is not kept again), and says which version one is about with `{"op": "heard", "id": "hd12", "about": "b3"}`.
Agents read them at `cut0://heard/<project>`; a run of cut0's own (its token is bound to a project)
is refused, and a token capped to class D sees each one withheld, so they never reach a model
through cut0's runner or a cloud route. A rule suggestion or a ruling that quotes one names it as
`heard`, and cut0 marks whether the quote is really in it (`quote_verified`).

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
