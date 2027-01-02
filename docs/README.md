# cut0 documentation

The pages are sorted by what you need from them: a lesson, a task, a fact, or the reasons behind
a design.

## Tutorial

- [Getting started](getting-started.md): check this Mac, open an example film, then go from a folder of
  your own footage to a film on the board.

## How-to guides

- [Make a film, from the footage to the finished file](how-to/make-a-film.md): for an agent that cuts, from
  the first look to the finished file, on one page.
- [A film, cut by cut](how-to/cut-by-cut.md): what a line of the story can say, sending a cut, the person's comments, one
  part another way, and the export.
- [Check what this Mac needs](how-to/check-your-mac.md): one command that lists what is there, what
  is missing and the step that fixes it.
- [Start cut0 at login](how-to/start-at-login.md): install it as a service, see whether it runs,
  undo it.
- [Connect an agent](how-to/connect-an-agent.md): lane tokens, scopes, budgets and the MCP
  configuration for Claude Code.
- [Let a chat hear cut0 by itself](how-to/agents-hear-by-themselves.md): your decisions, the faults of
  a version and a short brief, without the agent having to ask; for Claude Code and any other agent.
- [Ingest footage](how-to/ingest-footage.md): add a folder from the board or the command line,
  follow its progress, see what failed and why, try it again, skip folders, tune QoS.
- [Keep your Mac from filling up](how-to/keep-cut0-small.md): what takes room on your Mac, what goes by itself, and one press that
  frees the rest.
- [Keep heavy work inside limits](how-to/limit-heavy-work.md): how many jobs run at once, what one may take,
  the memory kept free, and `cut0 run` for what an agent runs.
- [Enrol and manage passkeys](how-to/passkeys.md): enrol, add a second passkey, recover, verify.
- [Back up and restore](how-to/back-up-and-restore.md): nightly backups, a backup on demand, a
  restore.
- [Update cut0](how-to/update.md): get a new version, what happens to the data, and how to go back.
- [Move cut0 to another Mac, disk or folder](how-to/move-to-a-new-mac.md): what to copy, where to
  put it, and what cut0 finds again by itself.
- [When the key of the log is lost](how-to/lost-key.md): what the log can still prove, and a new
  chain from here.
- [Read a Final Cut library](how-to/final-cut-library.md): one read, or a read after each backup.
- [Import an earlier board](how-to/import-a-board.md): decisions, answers and media from another
  board on the same Mac.
- [Follow Claude Code sessions](how-to/claude-code-sessions.md): turn a folder on or off, keep one
  session's text.
- [Follow a work folder](how-to/work-folders.md): turn a folder on, and the version files and
  preview movies an agent saves there become versions of their parts.
- [Make the film file](how-to/film-file.md): the parts joined into one file at one loudness, looked at
  at every join, with a small copy for a phone.
- [Give notes from your phone, in the chat](how-to/notes-from-chat.md): answer a film with times, and
  keep a shot by saying so.
- [Keep a shot, lock a part, ask for a shot back](how-to/keep-and-lock.md): tell every agent what
  has to stay, and be told when a version breaks it.
- [Start Ask and Agent runs](how-to/runs.md): ask in plain words, agree to a plan, pick a version.
- [Listen to a clip](how-to/listen-to-a-clip.md): let an agent measure a video's sound while it
  plays, with nothing downloaded.

## Reference

- [Command line](reference/cli.md): every `cut0` command and option, and the exit codes.
- [MCP server](reference/mcp.md): protocol revisions, tools, scopes and `cut0://` addresses.
- [The board](reference/board.md): the six views, the owner's acts and the keys.
- [HTTP API](reference/http-api.md): the board, owner, lead and media routes.
- [Owner actions and settings](reference/owner-actions.md): what the owner can write, and the
  settings that change what agents see.
- [Story read](reference/story.md): the film as scenes, the threads, the choices and who works
  where, as the board and agents read them; the first cut from Final Cut.
- [Techniques](reference/techniques.md): the editing techniques cut0 finds in a version by itself, the
  numbers of each rule and where they come from.
- [The list of shots](reference/list-of-shots.md): what each column is of the lists that `cut0 kit` makes a film from.
- [Change a cut](reference/change-a-cut.md): what can be said of a cut that exists, and how the answer proves that the rest stayed.
- [The shape of a film](reference/film-shape.md): where a cut builds, rests, turns and is highest, where nothing new
  comes, and what it sets up and pays off: what is measured, how often that is right, and what an agent says.
- [What fits here](reference/what-fits.md): the best pieces of the footage for a place in a cut, what is held against it, and
  how much each kind counts for this person.
- [Runs](reference/runs.md): how cut0 starts the agent for Ask and Agent requests.
- [Listen](reference/listen.md): the `listen` tool, what it measures and what it cannot.
- [Data and key folders](reference/files.md): what cut0 keeps on disk, and with which modes.
- [Parser and import limits](reference/limits.md): byte, depth, item and runtime caps across parsers, library imports, previews and guides.
- [Testing](reference/testing.md): the test suite and its opt-in tests.

## Explanation

- [How cut0 works](explanation/architecture.md): the event log, the views, the actors and the
  records.
- [The owner, agents and privacy](explanation/security.md): owner proof, lane tokens, data classes,
  holds and what is not covered.
- [Story records and precedents](explanation/story-records.md): decisions, precedents, the film
  as scenes and threads, levels, checks and roles.
- [Happenings](explanation/happenings.md): which clips were filmed in one go, how that is worked out, and what
  is written of them.
- [Several ways to tell a film](explanation/stories.md): stories an agent offers, you change and choose, and how a cut is
  laid from one.
- [Media analysis](explanation/media.md): ingest, scheduling, moments, search, frame lookup and
  previews.
- [Final Cut Pro](explanation/final-cut-pro.md): FCPXML export and the library connector.
- [The activity log](explanation/activity.md): door calls, Claude Code sessions and plain lines.
- [Live activity](explanation/live-activity.md): one stream of what agents are doing as they do it.
