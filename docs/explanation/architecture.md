# How cut0 works

cut0 is one local daemon. It keeps what is known about a video project in one place, so every
agent and the owner work from the same record, and nothing an agent adds can overwrite what the
owner decided.

## One append-only log

Everything cut0 knows is an event in one append-only log in SQLite (WAL). Each event carries its
project, its actor (with tool and version), what it is about, what it was derived from, its data
class and its schema.

Each event is chained to the one before with HMAC-SHA256, under a key kept in the key folder, with
the newest event's id and hash beside it. At a start the daemon checks the chain and that head,
refuses to start if either does not match, and compares every view with what the log says; one that
differs is built again. Tokens, settings and holds are read from the log, never from view rows.

Two starts need not read a long log first. After a stop, the database is compared with a signed digest
of it. And when cut0 was ended without a stop, with 50,000 events or more, it opens at once if its two
database files are the very ones it wrote last, unchanged by anybody since, as macOS says of them to
the nanosecond; it then checks every event and view while it runs, and says in its log when it is
through. [What that check can find later](security.md#what-this-does-not-cover) is said there.

One daemon writes one log. Before it looks at the log or the key folder, the daemon takes a lock on
each of the two folders, and a second one on either of them changes nothing and ends
([One cut0 at a time](../reference/files.md#one-cut0-at-a-time)).

When the key is lost for good, the owner can have cut0 begin a new chain (`cut0 lost-key`). Its first
event, of kind `chain`, is under a new key and holds one SHA-256 digest over every event before it as
stored. From then on a start checks the earlier events against that digest and the later ones against
the key: a change to an earlier one is noticed but not which, and what happened to them before the
new chain cannot be proven. See [When the key of the log is lost](../how-to/lost-key.md).

No version of cut0 rewrites an event, so a later version can write what an earlier one does not know.
Before it opens a log, cut0 looks for events of a kind it does not know and for the log's format, a
number that is raised when a known kind comes to mean something else. It is written into the log once,
as an event of kind `log_format`, right before the first event that an earlier version would misread. It refuses a log that is later than itself and changes
nothing in it. See [Update cut0](../how-to/update.md).

Views are tables built from the log for fast reads: assets, observations, claims, posts and story
records. They can always be built again from the log.

What an answer about a whole film is put together from (every fact of every clip, which file is which
clip, the clocks of the cameras) is worked out of those tables and held in memory. For a film of 150
clips or more it is also kept in the table `kept_over`, so that a start need not work it out again. That
table holds nothing the records do not hold already, and it is no view: a start does not check it, and it
may be deleted at any time. Beside it stand the event it was true at, that event's hash, and a digest of
the code that made it. Where any of them does not match, all of it is thrown away and made anew in a
thread of its own, while everybody else is answered. What came since that event is read on from there.

Once half of the memory cut0 may have is in use, what it holds of the films is let go. The table stays, and
the film that is asked for next is taken up from it again. Soon after a start the film something happened in
last is read before anybody asks, and the others only while a third of that memory is not in use yet. The app
for the Mac gives cut0 an eighth of the memory of a Mac with 32 GB or more, 8 GB at most.

While the readers of faces are at a film of 150 clips or more, the faces they bring are grouped into people
together, every ten minutes and once they are through. What the owner says of somebody, and what is held
back, counts at once.

While clips are being read the table falls behind. Every 20 minutes it is put down again for each film in
which something was found in 40 clips or more since, by the same thread.

A clip that is held back takes its rows out of the table with the very event that says so. A change of
what is shared takes out the rows of every agent, and a clip that leaves the film takes out those of the
whole film. This also holds for what is written while cut0 is off. Every clip's holds are looked at once
more before the first answer.

After a start each large film is read ahead a piece at a time, the one something happened in last first,
and whoever asks goes before what is only read ahead. A stop waits 8 seconds at most for a step that is
running. What is not through by then is queued again and done after the next start.

Jobs, what the worker does next and has done, are kept beside the log and are not part of it. Once a
day the rows of jobs that ended well over 30 days ago, and were run again since, are taken away. Every
failed job and the newest run of each stay, and the counts go on counting the ones that went.

## Actors

Three kinds of actor write events, and the database refuses what an actor may not write:

- **Extractors** write observations, each tied to a registered run (tool, version, parameters):
  what local tools measured.
- **Agents** write claims (subject, predicate, value, confidence, evidence) and story records.
  Every agent works as a lane, and the lane comes from its token. The lead is the lane that
  ingests, relays the owner's words and mints tokens.
- **The owner** writes verdicts (accept, reject, pick, edit), settings, holds, precedents, checks,
  passkeys and their own words. Only the owner writes these.

When the lead relays the owner's words from a chat, they are labelled "relayed", and a relayed
answer stays open on the board as "relayed, confirm or correct" until the owner confirms it there.

## Projects and assets

A project is one work. Point cut0 at a folder and each media file becomes an asset with a content
id: its size plus a partial hash, with the full SHA-256 following in the background. The content id
is the same for the same bytes under any name, in any folder, which is how holds follow a file and
how a Final Cut library's media joins the ingested assets.

## Records with provenance

Nothing in cut0 is a bare value. An observation names the run that made it; a claim names its
evidence and its confidence; a precedent quotes the owner's words, verbatim or paraphrased, with
their source. A claim never carries a status or a verdict of its own: only the owner's verdicts
set its status, and a pick sets the others aside.

## The door

Agents reach cut0 through one door: MCP at `/mcp`, or the same tools on the JSON API. The door
checks the token's scopes and budget, filters every reply for what the lane may see, and keeps an
activity log of every call. See [The owner, agents and privacy](security.md) and
[The activity log](activity.md).

## The board

The owner works on a review board in the browser, on `http://localhost:<port>`. The board's API
serves the queue of decisions, posts with their media, the activity log, media views, search and
runs, and takes the owner's actions. The daemon serves the board page from the folder `src/board`
(plain files: HTML, CSS and JavaScript modules); the page opens the owner's session and shows the
film in six views (see [The board](../reference/board.md)). `--board <dir>`
serves another page's files from a folder.

## Built-in modules only

cut0 uses only Node's built-in modules, including `node:sqlite`, and Apple's frameworks through
one Swift tool built from source. There are no packages to install.
