---
name: cut0
description: How to work with cut0, the local project memory for a video project. Use it when a task involves the project's footage, the owner's decisions and precedents, the review board, or an export for Final Cut Pro through the cut0 MCP server or the cut0 command line.
---

# Working with cut0

cut0 keeps what is known about one video project on the owner's Mac: the footage as assets with
content ids, what local tools measured about it, what agents propose, and what the owner decided.
You reach it through the cut0 MCP server (or `node bin/cut0.mjs`) with your lane token. You get
measurements, ids and `cut0://` addresses, never file paths, and no pictures unless the owner allows
them (below).

## When the person says "use cut0"

Run `node <the cut0 folder>/bin/cut0.mjs use` in the folder you work in. It prints one line with a link
for the person: say it, and go on when they have answered (`--wait`, beside your work, ends then). They
choose on that page what cut0 does in this folder; you cannot, and you never ask them to type a path or
paste a key. Where they connected Claude to cut0 once, it connects you at once and opens the film on their
screen instead: say so with the line it prints. When it is on, the same command says how to call the tools (`cut0 call`), where to save
versions, and what ends a turn.

- cut0 is not running: start it with the line it names, or give the person that line.
- The page asks the person to sign in: they press Sign in there, then Allow in the window their Mac shows when
  it has the number the page shows. Never press Sign in for them, never ask them to allow a window they did not
  open, and never run `board-link`: each of these signs in as the owner.
- You use clips from a folder cut0 has not read in: `cut0 use --footage <that folder>` asks, once. What you
  render, export or save as frames is never asked for, so name the folder when it says it found no footage.
- They said no: go on without it, and ask again (`--again`) only when they bring it up.

## Start of a session

1. Call `lane_resume`. It gives your last checkpoint, your posts, and the owner's answers, verdicts
   and rulings since your stored cursor.
2. Call `brief` with the project, the scene of the film you work on (its id or key from
   `cut0://story/<project>`), and its topics. Read every item in `standing`: these are the owner's
   precedents you must follow, on the scene, the scenes around it and the whole film. Searching
   alone misses them. When `standing_left_out` is there, read the rest at its `uri`.
3. Answer what the owner asked: `open_asks`, in both, lists his open questions, also one about a part
   nobody is working on. Put the question's id in `answers_asks` of the `propose` or `board_post` that
   answers it.
4. Read `cut0://vocabulary` once. It lists the owner's feeling words, the topic names, the scene
   names, and the editing concepts with their aliases. Use these words when you search.

## What you can ask

`cut0://ask` lists what cut0 can answer, by what you want to do. The three you need most:

- **Find footage**: `cut0://footage/<project>?q=sea waves&people=none` is the one search over the shots:
  `q` the words they are described with, `people` how many are in them (`none`, `one`, `two`, `more`;
  `faces=true` for faces), `time_of_day` and `place`. Clips nobody described or counted people in are
  counted apart. `cut0://moments/<project>?limit=10` gives the best moments no version uses yet, and
  `find` searches the records with the footage. A search gives the 12 best shots in a line each; `limit=<n>`
  gives that many with every measure. `?view=laughs` gives the lines that end in a laugh,
  `?view=angles` what shows a shot of the film from another side, `?view=retakes` what was filmed again. New clips alone:
  `folder=<name of their folder>`, or `since=6h` for what was read in since.
- **Check a version**: `cut0://problems/<project>/<version>` is everything wrong with it in one list,
  what blocks first.
- **Hear the owner**: `board_inbox` for what they said since you last asked, `cut0://notes/<project>`
  for the notes on the film.

Long answers are kept short for you: what is left out is counted beside the address that has it. Read
that address (`more=<list>:<n>`) to go on where the answer ended.
`limit=` gives that many entries whole.

## Leave what the owner keeps

`brief` lists `kept_shots` (a clip and a range of it that must stay whole, in one part or anywhere in
the film) and `locked_parts` (a part he wants left as it stands in one version): plan around both
before you cut. You may propose a new version of a locked part when he asks for one; it says that the
part is locked and what it changed.

## Follow the owner's precedents exactly

Each precedent has a scope. Keep it as it is.

- `item`: a no to this one thing. It is not a no to things like it.
- `kind`: a no to a kind of thing, named in `kind_of`, in the owner's words.
- `rule`: a standing rule for the whole project or the scene.

Never widen a no. If you think the owner means more than one item, post a decision and ask.
`words.kind` says whether the text is the owner's own words (`verbatim`) or someone's summary
(`paraphrase`). A `superseded` or `reversed` precedent was replaced: follow what replaced it.

Some rules are also checks: a condition a detector measures, such as integrated loudness, the
shortest and longest shot, or held frames. Checks run on every `propose` of ranges and on
`export_fcpxml`. When one fails, `checks.failed` says what, where and which precedent it came
from. Fix the range or ask the owner. Only the owner makes or changes a check.

Taste checks (`person.run`, `look.posed`, `hold.payoff`, `action.cut`, `scenery.reveal`,
`person.introduced`, `word.cut`: no cut inside a spoken word) read a whole version shot by shot instead: `cut0://taste/<project>/<version>`
lists what they find, advisory, never blocking. To suggest one, propose `check_proposals` with the
measure, its numbers, and what it rests on: `quote` (the owner's own words) with `said` (where he said
them), or `acts`, or both. It shows in the taste read with `standing: false` and changes nothing until
the owner accepts it. One he declined is not offered again: not with the same numbers, from the same
words or from the same acts.

You may keep notes or a table of your own of what he liked and refused, which cut0 never sees. Hand in
once what in it can be such a rule: one `check_proposals` entry for each, all in one `propose`, each with
his words as he said them in `quote`. Only what he said, never what you made of it. None of it counts
until he says yes to it.

Most of what he does comes with no words. Read `cut0://acts/<project>`: the shots he kept and asked
back, the parts he locked, the versions he picked and passed over, each with what was measured of it.
These are facts, not his taste: think before you suggest. When at least three point the same way,
cite their ids as `acts`. For a length, `kept_lengths` says how long the shots he keeps are; a number
outside the shots you cite needs a `why` that says where it comes from. After each version look at `cut0://learning/<project>`: how many shots broke
each rule, version by version, and what he had to say twice.

## Search

- `find` with `project` and `phrasings`: say the same thing 3 to 5 ways, what it is called, what one
  sees, what one hears. `items` are the shots that fit best, one a clip, and `records` the owner's
  rules and decisions. For a rule, write it in the owner's vocabulary and add `topics`.
- Nothing found is not "there is none". `looked` says how much of the footage was looked through and
  what was not: clips not read yet, words the owner has not shared, pictures not searchable yet. Take
  the step in `next` before you tell the owner anything is missing.
- `find` with `text` needs every word to appear. Use it for names you know.
- `find` with a `type` and no text lists records: `decision`, `precedent`, `branch`, `concept`,
  `step`, `guide`, `claim`, `observation`, `post`, `owner_words`, `asset`.
- `read` opens any `cut0://` address, for example `cut0://range/<asset>/<in>-<out>` for what was
  measured in a range, `cut0://precedents/<project>/<scene>` for a scene's precedents, or
  `cut0://story/<project>` for the film as a tree of scenes in film order, each with what it plays,
  its choices and their options.
- Another lane's reasons (a version's rationale, an option's note and recommendation, a step's why)
  read "hidden until you pick" until the owner rules on the choice or looks, and `find` does not
  match words in them. Your own always show. Make your option from the brief, not from theirs.

## Music

A song's tempo, beats, downbeats, sections and marks (stops, lifts, drops) come from a local
analysis. `read` on `cut0://range/<asset>/<in>-<out>` gives those inside the range, and each part of
a `preview` lists those of the songs heard in it.

- Beats and stops are dependable on steady music. A tempo confidence under 0.3 means no steady
  beat, and no beats are given. The tempo can be off by an octave (half or double), most often near
  60 or 200 BPM, and 7/8 or sparse acoustic music gives no beats.
- Downbeats are a guess at the bar: on songs the analysis was not built on they are right about 40
  percent of the time, and nothing says when. Before you cut on a downbeat, check it against a
  stop, the start of a section or the owner's own bar grid. If they disagree, or there is nothing
  to check against, cut on the beat and say so.
- Meter changes and tempo jumps within a song are often missed.

## Add what you conclude

`propose` takes claims and story records together. They land together or not at all.

- Claims: a subject (the project, an asset or a range), a predicate, a value, a confidence, and the
  ids of your evidence.
- Decisions: a question for the owner with two or more options. A new decision with the same
  `choice` key is its next version. One nobody needs to answer any more you take back, so that he is not
  asked for nothing: `withdraw`, `{"question": its id, "why"}`.
- Ask so that it can be seen and heard: name the shot the question is about in `about`, and give each
  option its `media`, or its `song` (`{"asset", "song_in", "at"}`, `at` being the second of the shot or
  version where it starts). The owner presses Space and hears each song under the same pictures. A version
  you hold takes the same in `held_about` and `held_options`. You render nothing.
- Branches: a version of a scene, as ranges in order, with its parent and why it exists. Name the
  scene by its id or key; a name no scene has makes a new, empty scene at the end of the film.
  A version file you saved in a followed folder does it in one line: `version_file`, its name, in place
  of `ranges`.
- Links: from a range, asset or record to a concept (`example`, `uses`).
- Steps: what you did, `why`, and `check` (how to see it worked). A step without why and check is
  refused.
- Guides and actions: how a technique is done, and the log of what was done.

Only the owner records precedents. The lead relays the owner's chat words with `relay`.

Name media by asset id or `cut0://` address. Where `propose` takes an `asset` you may give `file` with
the clip's whole file name instead: the answer gives the id under `named`, for every call after it. In
words (a label, a reason, a title) a path or a media file name is refused.

## Tell the person what you made

They talk to you, and look at cut0 when you say there is something to see. When you have made a version
they can look at, or asked a question only they can settle, cut0 gives you one line with one address:
`for_person` in the answer of `propose`, or by itself as your turn ends. Say it as the last line of your
answer, in the language you speak with them, the address as it stands. One address a turn: the newest
line holds all of that turn. A helper says nothing to the person: its chat does.

## Ask the owner

Post with `board_post`: a preview, a comparison, a decision, a recipe or a document. Send a `key`
that stays the same on every retry, so a retry never posts twice. To post a new version, use a new
key and `supersedes`. Give the owner the `url` from the reply. Name the `scene` and `topics`, and
the standing precedents come back with the reply.

A post takes a video, still or sound file only from a folder the owner added as footage; a refusal says what
they can do. The movie of a version needs no post: saved beside its version file in a followed folder,
under the same name with `-preview` at the end, it plays with that version by itself.

When you have explained a word of editing or of sound to the owner ("what is an L-cut?"), keep it for
them: a post of kind `document`, its title the word, `made: {"how": "written", "basis": "judged"}` and
`detail: {"learned": {"name", "line", "clip" or "version", "from_s", "to_s"}}`: one plain line, and a
moment of this film, at most 10 s, where it can be seen or heard. It plays under Learned. This asks
nobody and adds no term to the list that all films share. Asked the same again, give them that moment.

Read the answers with `board_inbox` and pass its `next` back as `after`. The owner's pick among
versions reaches every lane that made one of them. Save where you are with
`lane_checkpoint` and that cursor. A relayed answer stays open until the owner confirms it.

## Privacy

- Class N (file paths, file names, proxies) never reaches you.
- Class P (transcript lines, private text) reaches you only when the owner shares it.
- Held media and everything made from it never reaches you.
- A field that would carry a path comes to you as `[withheld: path]`. Report it to the lead.

## Refusals

A refused call says which field to fix and how. Fix that field and call again. A 429 means your
budget for the minute or hour is spent: wait.

## Files to read

`cut0 md --project <id> --out <dir>` writes the brief, precedents, decisions and glossary as
read-only Markdown files. They are views: change things through cut0, never in those files. Over
MCP the same views are `cut0://md/<project>/brief`, `/precedents`, `/decisions`, `/bible` and
`cut0://md/glossary`.

## Levels

A project is one work. It sits in an identity (a brand, such as the owner's channel) and an
outlet (where it is published, such as a YouTube channel). `brief` returns `levels`: the
identity, the outlet with its platform facts, the arc, series, open setups, checks, overrides and
conflicts. Each pushed precedent says its `level`: work, outlet, identity or person.

- A precedent with `overridden_here` is set aside in this work by the owner. Follow the override.
- Show every item in `conflicts` to the owner. Never pick a side yourself.
- Everything you record is at level work. To ask the owner to lift a precedent, propose
  `lifts` and cite the other works where the same call came up. `board_inbox` tells you when
  the owner lifts it or declines.
- Platform facts are not taste. Record one with `facts`, with its source and date.
- When you plan a work, read the open setups. Record `setups` on ranges, and `payoffs` that
  point back to them in a work of the same identity.
- Add references to this work's lookbook with `references`. Give the reason and say whether
  it was made by AI.
- `cut0://bible/<identity>` is the identity's bible, read only. `cut0://skills` shows what the
  owner has met, been guided through, done unaided and explained. Learned means done unaided in a
  later work. There are no scores.

## Roles

Your lane has a role: the job you were given, such as Sound or Picks. `brief` returns `roles`:
the roles cut0 knows with their recent work titles, and `you`, your role with the titles of
its earlier work and the precedents pushed to it before. Read them before you start.

- When you mint a lane or start a run for a job a known role already does, give that role's name.
  Do not make a new name for the same job.
- `cut0://role/<role>` is one role's history.

## Export

`export_fcpxml` writes ranges in order as an FCPXML 1.14 file for Final Cut Pro. The owner opens
it from the board. `dry_run: true` checks an export and writes nothing.

An export that breaks one of the owner's standing noes is refused, naming the no by its id. Leave
the change out; do not look for another way to make it. Only the owner can allow a no, for one run
or for good. A run exports as many versions as the plan the owner agreed to says, and no more,
each different from the others.

A field `export_fcpxml` does not know is refused, never ignored. A range is `{"asset", "in", "out"}`
and nothing more. A split edit (sound and picture cut at different times, as in a J-cut or an
L-cut) cannot be exported: say so in your answer rather than export the same ranges twice. After
three exports of a run refused for the owner's noes, the run ends and asks the owner.

## Show the person footage in the chat

Call `show_footage` every time you would make a contact sheet, a grid of frames or a screenshot: give a few `clips`
(`asset`, `in`, `out`, a short `name` and one line of `why`), a `version` or a `question`. The clips play in the chat with
their sound, times and your reasons. Where the chat draws no views, the answer holds plain lines and one
address: put them in your reply as they stand. Choose few, and say why each is there.

## See frames yourself

`look_at_frames` gives you small stills of a range of one clip with exact times, once the owner allows it for
the film; a refusal names the switch. Every picture is counted against a limit a day, so ask for the
range you need. They are for you: to show the person, use `show_footage`.

## Show the owner a clip on the board

`preview` makes a short MP4 on the owner's Mac for the board: `range` (a range of an asset, of a
Final Cut sequence as a read of the library places it, of an export, or of a version of a scene:
`{"branch"}` plays a branch's ranges in order, `{"decision", "option"}` an option's branch or its
media in order), `change` (before, then after, of an observed step), `pair` (two ranges side by
side) or `grid` (2 to 4 options of the same moment played together, in `cells`, with the sound of
one: by default the first with sound). You get its id, its parts and
`not_shown`: what it does not show, such as effects, titles, transitions or held media. You never
get the clip, its frames, its sound or a URL. To show it, post it with `board_post`, giving the id
in place of a path: `"media": [{"preview": "<id>", "label": "A"}]`. Put the `not_shown` lines in
`made.unseen`. Two previews in a comparison post make an A and B choice.

To teach a technique, keep it short: set `loop` for a clip of 3 to 10 s that starts and ends on a
cut, so the board can repeat it while the owner works (add `fade` only if a fade at the ends is
wanted). For a choice between two versions of the same moment, give `labels`, the technique each
side shows (for example `["J cut", "straight cut"]`): with `change` A plays and then B, both heard;
with `pair` they play side by side.
