# Story records and precedents

Beside what was measured, cut0 keeps the story of a work: the questions put to the owner, what the
owner decided and why, the versions of each part, and the craft behind them. Agents propose; only
the owner rules.

## Story records

Agents propose:

- **Decisions**: a question for the owner with two or more options, each with media and song
  in-points. A new decision with the same `choice` key is its next version.
- **Branches**: a version of a part as ordered ranges, with its parent and why it exists.
- **Concepts** and **concept links**, with SKOS fields: an editing concept, and a link from a
  range, asset or record to it (`example`, `uses`).
- **Steps**, **actions** and **guides**: what was done, why, and how to check it worked; the log of
  what was done; how a technique is done. A step without a why and a check is refused.

`propose` takes claims and story records together, and they land together or not at all.

## Precedents

Only the owner records precedents: a pick, a no, a rule and the like, with the owner's words marked
verbatim or paraphrase, quoted by text and file (never by line number), and a status of standing,
open, superseded or reversed. A no keeps its scope: one item, a kind of item, or a standing rule.
It is never widened without the owner. A pick or a no is on a decision's options, or on versions
of one part (`branches`) the owner compared without a decision; a newer ruling on the same decision,
or on that part's versions, supersedes the older. A ruling reaches, in their inboxes, the lane that
asked the decision and every lane that made a version among those compared.

When a precedent quotes a note in a folder named with `--notes`, cut0 finds the quote's current
line there when it shows the precedent.

## The story as parts

The story reads as the film's parts in film order. A part's place is the earliest film time its
records give: a board post they link to (as its newest version has it), or a range of the film.
The film is one Final Cut sequence: the one named with `film`, or else the one most of the story's
ranges are on; a range of another timeline gives no place. Parts without a place follow in the
order they were made. Each part holds its choices:

- a decision, with its options;
- the versions of the part that no decision's option shows, as one choice;
- for the owner, a run's two versions.

Each option says who made it (a lane's role and mark, or the owner when it is one range of the
owner's own timeline; an agent's re-edit of that timeline is the agent's), what it shows, how long it is, its status and its preview. A choice of 2 to
4 options that can be shown carries one grid of them, played together on one clock. Nothing is
kept for the story: it is made from the records on each read. The owner reads it on the board, and
agents read `cut0://story/<project>` with the door's rules: a ruling of class P is withheld from
them until the owner shares class P, and so are the statuses it would show and the reasons it
would show of other lanes. No record an agent reads names it. A ruling on a class P decision, or
among versions one of which is class P, is class P itself, as it carries their words and labels,
and so is one that supersedes or reverses a class P ruling, as it names it. The owner makes any
pick private by asking for class P.

Until the owner picks, every option's reasons wait, marked "hidden until you pick": its note, its
branch's rationale, the why of the steps made for it and the maker's recommendation, so the owner
compares what each shows first. People learn more when they decide before they see the answer, so
the owner decides first by default, and is never made to: the `reveal` op shows a choice's reasons
before the pick, with the session alone, and is recorded as its own event, and a pick after it
names it (`revealed`), so the record shows that the owner looked first. Once the owner rules on a
choice (a pick, a no or a delegation), its options' reasons show; a reveal shows the options the
choice holds as the owner looks, and a version made after the look waits. A version added after a
pick among versions opens the choice again, and its own reasons wait.

The same rule holds wherever the board shows what agents said: the activity log, a lane's recent
calls, the live stream and a file's record withhold the same fields of a `propose` call and of a
step, and a run's view and its calls withhold its answer and its reasons while its two versions
wait. A call that wrote no record, such as a refused one, has its reasons withheld while any choice
in the project waits.

Agents read by the same rule. A lane always reads its own reasons; another lane's rationale, note,
recommendation and step whys read "hidden until you pick" in the story, in a record, in `find` and
in `brief`, until the owner rules on the choice or looks. Each reason goes by the lane that wrote
it: an option's note and recommendation by the decision's maker, a version's rationale by its
maker, a step's why by its writer. While they wait every option reads the same, so none shows
which one has a note or a recommendation, and `find` matches another lane's record by what it
shows, never by its reasons. Options made apart stay apart: designers shown an example before they
start copy its features, its flaws included (Jansson and Smith, "Design fixation", Design Studies
12(1), 1991).

The owner picks with the `story_pick` op, signed like any owner action. One pick compares at most
200 versions: past that, the owner picks among 200 of them with the `precedent` op, and the choice
reads picked, the versions left out of it open, until a version is made after it. A pick among
fewer leaves the choice open. The pick is a precedent: on the decision, or on the versions
compared. It is at the work level unless the owner names another, and every lane that made an
option hears of it in its inbox. A pick is not a no to the
other options: the owner gives reasons for any of them in `rejected`.

## Pushed, not only searched

Searching alone misses precedents. So any call that names a part and topics (`brief`, `propose`,
`board_post`, `find`) returns the standing precedents for them. `find` takes several phrasings of
one question and searches their union, and `cut0://vocabulary` lists the owner's words, topics,
parts and concept names to write them with.

## Levels: person, identity, outlet and work

A work (a project) sits in one identity, a brand such as a channel or a company, and one outlet,
where it is published, such as a YouTube channel.

- Precedents and checks are at the work level until the owner lifts them. Agents may propose a lift
  that cites the works where the call came up, and they hear in their inbox when the owner lifts
  or declines it.
- Rules flow down from the person to every identity, and from an identity to its outlets and works.
  Identities never share rules.
- A work that does not follow a rule gets an override with the owner's reason, and the rule is
  never edited.
- Platform facts carry their source and date. They cannot be overridden, and an export that breaks
  one is flagged.
- Conflicts are listed for the agent and the owner, never settled by cut0.
- An identity holds its arc (superseded, never overwritten) and its series. A setup on a range
  stays open until a later work pays it off. `cut0://bible/<identity>` is a read-only view.
- Skills per concept record what the owner met, was guided through, did unaided and explained.
  Only unaided in a later work counts as learned, and there are no scores.
- References sit in the owner's swipe file, an identity's look book or a work's lookbook, each use
  with its own reason, and each says whether it was made by AI.

## Checks, counters and suggestions

A rule the owner states that a detector can measure (integrated loudness, the shortest and longest
shot, held frames) can become a check. Checks run on every proposal of ranges and on every export,
and the reply says what failed, where, and which precedent it came from. Only the owner makes,
widens or retires a check.

Each precedent counts, from events, how often it was pushed to a lane, followed, edited and
overridden. When three or more precedents of one kind and topic agree, the board offers the owner
a rule or a check that cites them. Nothing changes until the owner writes it.

`node scripts/learning-eval.mjs --data <folder>` replays the owner's decisions in time order and
reports how often earlier precedents would have found and agreed with each one.

## Agent roles

An agent joins with the role it is given: the role named when its lane is minted (the lane's name
by default), the role a run starts with, or a Claude Code subagent's type. cut0 keeps no list of
roles. Each new role gets a mark, a shape and a colour it keeps, and a history of its work: the
records it changed and the precedents pushed to it. `brief` lists the known roles, so the same job
keeps its role. The owner can merge two roles, and both histories stay.

## Editing concepts

45 editing concepts are seeded at start from `src/concepts.json`: definitions, what each is for,
steps in Final Cut Pro, and source links.

## Markdown views

The brief, precedents, open decisions, bible and glossary are also read-only Markdown: over MCP as
`cut0://md/...`, and as files with `cut0 md`. They are views; change things through cut0.
