# Working with cut0, part by part

[SKILL.md](SKILL.md) is what to read first, and enough to begin with. Here is the rest: read a part when you come to it.
In cut0 each is an address of its own, by its heading: `cut0://skill/music`, `cut0://skill/ask-the-owner`.
`cut0://skill/parts` lists them.

## Turning it on

When the person says "use cut0", run `node <the cut0 folder>/bin/cut0.mjs use` in the folder you work in. It prints one line with a link
for the person: say it, and go on when they have answered (`--wait`, beside your work, ends then). They
choose on that page what cut0 does in this folder; you cannot, and you never ask them to type a path or
paste a key. Where they connected Claude to cut0 once, it connects you at once and opens the film on their
screen instead: say so with the line it prints. When it is on, the same command says how to call the tools (`cut0 call`), where to save
versions, and what ends a turn.

- cut0 is not running: start it with the line it names, or give the person that line.
- It says it cannot tell which program you run in: run it again with `--for codex`, `gemini`, `cursor`, `zed`,
  `antigravity` or `claude-desktop`. Then the tools are in your own list from your next start, and what the person
  decides reaches you by itself or as `from_cut0` in the answers of the tools: read that first.
- The page asks the person to sign in: they press Sign In there, then Allow in the window their Mac shows when
  it has the number the page shows. Never press Sign In for them, never ask them to allow a window they did not
  open, and never run `board-link`: each of these signs in as the owner.
- You use clips from a folder cut0 has not read in: `cut0 use --footage <that folder>` asks, once. What you
  render, export or save as frames is never asked for, so name the folder when it says it found no footage.
- It read footage into the wrong film, or the films have names that say nothing: `cut0 films`, then say what you see and
  propose the change ([cut0 films](../../docs/reference/cli.md#films)). They press once, and once more undoes it.
- They said no: go on without it, and ask again (`--again`) only when they bring it up.

## Story and songs first

Before building cuts for a new film, agree with the owner on what the film is about, the ordered parts, and the songs:

- Read `cut0://story-plan/<project>` (and the top of `session_brief` / `cut0://story/<project>`).
- Propose a draft plan via `propose` with `story_plan: { premise, parts: [{ name, role, feel }], songs: [{ asset, title, part }] }` (song maps come from cut0's local audio analysis: BPM, real starts, phrase ends, vocal entries; never put song lyrics in any field).
- With more than a handful of clips the order comes before the parts. `cut0 kit stories <dir>` (`cut0://stories/<project>/how` without a shell) gives what they kept, turned down and ruled, what happened, and the questions that find an order of this film; `propose` `stories` puts two or three of them side by side on their Story page. What they change or choose there you hear by yourself, and `cut0 kit lay <dir> --story` lays the one they chose: the parts, their order and why each is there come from it.
- What the film is about, its parts and its song are theirs to say: `cut0 kit begin` asks for what is missing, in one question, and fills in no song they did not name.
- A song of your own choice is a guess until they say yes to it: name it when you show the cut, and pass on what they say with `relay`, with its name. Every cut with a song they never said yes to says so.
- Only the owner confirms the Story and Songs Plan on their Film page. If you propose cuts before a plan is confirmed, cut0 returns a soft advisory rather than blocking unless the owner sets a standing rule.

## Start of a session

1. Call `lane_resume`. It gives your last checkpoint, your posts, and the owner's answers, verdicts
   and rulings since your stored cursor.
   Where a cut was sent before, read `cut0://so-far/<project>` next, unless you were given that page as you began: what the
   film is about, what they said of the newest cut, what the last chat left unfinished, what was tried and decided, what
   comes next. Go on from there, and not from the start.
2. Call `brief` with the project, the scene of the film you work on (its id or key from
   `cut0://story/<project>`), and its topics. Read every item in `standing`: these are the owner's
   precedents you must follow, on the scene, the scenes around it and the whole film. Searching
   alone misses them. When `standing_left_out` is there, read the rest at its `uri`.
3. Answer what the owner asked: `open_asks`, in both, lists his open questions, also one about a part
   nobody is working on. Put the question's id in `answers_asks` of the `propose` or `board_post` that
   answers it.
4. Read `cut0://vocabulary` once. It lists the owner's feeling words, the topic names, the scene
   names, and the editing concepts with their aliases. Use these words when you search.

## Going on with a film other chats made

- Before you change a shot, read what they want of it: `cut0://so-far/<project>/shots` (`?part=<name>` for one part).
  "Longer" and later "too long" leave a length between the two. A shot they kept stays whole.
- Before you ask them something or build something new, such as a 3D scene or a title, look whether they answered it or said no to
  it: `cut0://so-far/<project>/decided?about=<your question or idea>`. When you ask in the chat, pass the answer on with `relay` and
  your question as `context`: the next chat has both.
- Before you make an opening, a change from one part to the next, an ending or a whole cut, ask `taste` with one sentence
  of it. Build on what made the one they liked work, not on how it looked. Where yours comes near something they turned down, do it otherwise, or
  say when you show it what is different now. `tried.ideas` has every idea already tried for that place: read them all, for yours may be one of
  them in other words. Where they liked nothing of the kind yet, show something small first.
- Before you make a version of a part, see `cut0://so-far/<project>/tried`: what was tried and why it was dropped. Try with
  `cut0 kit try`, with `--why` and their words in `--asked`, so that the next chat knows of it. Where they said no to something
  like it, it says so before you change the list, by the words alone. Then try another way, unless they ask for it again.
- What you leave in the lists, the tries you began and the questions you put on the board are told to the next chat by
  themselves. You write no report.

## What you can ask

`cut0://ask` lists what cut0 can answer, by what you want to do. The four you need most:

- **Find footage**: `cut0://footage/<project>?q=sea waves&people=none` is the one search over the shots:
  `q` the words they are described with, `people` how many are in them (`none`, `one`, `two`, `more`;
  `faces=true` for faces), `time_of_day` and `place`. Clips nobody described or counted people in are
  counted apart. `cut0://moments/<project>?limit=10` gives the best moments no version uses yet, and
  `find` searches the records with the footage. A search gives the 12 best shots in a line each; `limit=<n>`
  gives that many with every measure. Nothing measures what is funny or went wrong: ask for "funny moments" or "bloopers", which
  find what somebody saw happen, and look at each where `looked_at` is false. Where the answer says that
  short events may be missed, the clips are known from stills alone: look at them once (below) and write down what you see at its
  second. Every later search gives that first. `?view=laughs` gives the lines that end in a laugh,
  `?view=angles` what shows a shot of the film from another side, `?view=retakes` what was filmed again. New clips alone:
  `folder=<name of their folder>`, or `since=6h` for what was read in since.
- **What happened, and when**: `cut0://happenings/<project>` is the whole film in about a page, one line for what was filmed in
  one go, with its best seconds; `/<happening>` gives its clips. Where it says that nobody looked yet, look once
  (`cut0 kit look`, or the tool `look_at_happenings`) and write a line for each clip: what happens, not what is there. Say who
  somebody is by how they look (`P1`), never by a name you guess. The person's own words stand over yours.
- **Find what is funny between people**: it is seldom in one clip. First the evening: each clip a search gives says which
  `happening` it is of, and `cut0://happenings/<project>/<happening>` has all that was filmed around it, in order.
  `cut0://pairs/<project>/<happening>` gives leads there: something said, and what came otherwise. What
  belongs together weeks apart is in `cut0://links/<project>?asset=<clip>&t=<second>`: what could come next, and why. Then one clock:
  `cut0://range/<asset>/<in>-<out>?view=clock` shows which word and which movement fall on the same instant. Then look at the
  pictures of those seconds yourself. Then ask the person whether it is one. A lead, a laugh, a quote or a file name is never
  a joke that was found: do not offer it as one, and say what you have not looked at.
- **Choose the seconds of a clip**: `cut0://seconds/<project>/<clip>?long=2.5` gives the few pieces one would take for a place
  so long, each with why and with what only it has, and what happens in the clip when. Read it before you guess an in and an out, and look at each
  piece before you take one: the first is not known to be the best. Where somebody looked, what they saw happen stands there at its second.
- **Check a version or a cut**: `cut0://problems/<project>/<version>` is everything wrong with it in one list, what
  blocks first: a version of one part, such as `b12`, or a whole cut you sent, by its name, such as `cut-2`. Of a cut it also
  says which song, parts or story in it they never agreed to (`agreed`), and which rules of theirs nothing measures.
- **Hear the owner**: `board_inbox` for what they said since you last asked, `cut0://notes/<project>`
  for the notes on the film.

Long answers are kept short for you: what is left out is counted beside the address that has it. Read
that address (`more=<list>:<n>`) to go on where the answer ended.
`limit=` gives that many entries whole.

## Leave what the owner keeps

`brief` lists `kept_shots` (a clip and a range of it that must stay whole, in one part or anywhere in
the film), `locked_parts` (a part he wants left as it stands in one version) and `not_to_touch` (a stretch of
a cut that stays as it is: the same shots, order, lengths and sound, wherever it starts): plan around them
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

`session_brief`, `lay_shots` and `cut0://learning/<project>` tell you what they ask for again and again, with their words and the
shots of the newest cut that are as they asked not to have them. That is no rule: go by it where they said nothing else, and
say so when you do otherwise. When you are given a question to ask them ("Shall that hold for this film, or for every film?"), ask it once, in
your next message, in their language. Pass the answer on with `relay`, letter for letter: `{"verdict": "rule", "suggestion":
"<its id>", "text": "<their answer>"}`, or `"verdict": "no"`. For every film only they can set it: tell them where. A yes with a "but" is a rule in their own words, without
`suggestion`. Never answer it for them, and never ask twice.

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

- `find` with `project` and one plain sentence in `phrasings`, all of it together: "quiet moments by the
  water with two people, not used yet". How many people, who, where, when, how loud, calm or wild, how
  the camera moves, what is said and heard, and whether the film has it are read out of it. `items` are
  the shots that fit all of it, one a clip, each with its seconds and `why`; `near` have only a part, and
  `without` says what each lacks. `asked` says how it was understood, what could not be looked for and,
  where nothing fits, which piece left nothing (`emptied_by`): read it, change `asked.pieces` and send them as `pieces` to ask again.
- Where words alone matter, say the same thing 3 to 5 ways, what it is called, what one sees, what one
  hears: a shot needs only one of them. `records` are the owner's rules and decisions; for a rule, write
  it in the owner's vocabulary and add `topics`.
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
- A song has to be shorter, or longer, or big at a second of the film: do not join it at a beat by yourself. `cut0 kit song <dir>
  --song <file> --length 90 --big-at 52` finds where the same music comes again and says several ways, over on the song's own
  last chord, each with its joins, what is left out and how likely a join is heard; `--use 1` makes the file and gives its
  row for the list. What it can not do well it says, with the nearest that it can. A film laid with `cut0 kit lay` needs none of
  this: `ends with the song` on the song's line joins it the same way.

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

What the owner says in chat counts as said, with nothing for them to confirm. What they ask of the film before there is any cut is relayed too, before you work on it, each wish by itself and with no `version`: `rule` for what holds for all of it ("nobody sees Joe"), `note` for the rest ("about five minutes", "begin with the empty beach"). A wish said by the way, or in the middle of a long message, is one as well. The next chat knows what was relayed, and no more. Whenever the owner replies in chat with feedback on a version, relay all of their verdicts in one `relay` call right away (never read chat prompts automatically; relaying is always an explicit agent act, and what it writes stays marked as relayed):

```json
{
  "project": "<project>",
  "version": "film-v7p",
  "verdicts": [
    { "text": "<what they typed, letter for letter>", "words_kind": "verbatim", "verdict": "no", "scope": "item", "topics": ["credits"] },
    { "text": "<what they typed, letter for letter>", "words_kind": "verbatim", "verdict": "yes", "scope": "part", "part": "arc-a", "topics": ["pacing"] }
  ]
}
```

`words_kind` says whose wording `text` is: `verbatim` where it is letter for letter what they typed or said, `paraphrase`
where you put it into words, in whole or in part. Nothing is kept without it. Copy their sentence rather than sum it up: only
their own words are told in quotation marks later, and only those count as praise or as something they keep saying. Sent with
`cut0 call relay` from a chat on this Mac, cut0 looks their words up in the chat and marks them itself. A sentence marked
wrongly before is put right by sending the same text again with the right mark.

Where they name a time in the film they were sent ("3:12 too long, 4:05 keep"), give one verdict for each
time, with the time as `t` (a stretch as they said it: `"0:20 to 0:27"`) and the name the film was sent under as
`version`. cut0 finds the shots, and it counts at once: a yes keeps them, and there is nothing for them to confirm.
"Keep this shot" is a yes: the shot stays, anywhere. "Don't touch it" is `verdict: "lock"`: the stretch stays whole, as it is
there. A save that changes it is told to you with the rows to put back, and `cut0 kit send` stops until they are back or
they let it go.
What they like is passed on as much as what they turn down, at its time. The answer then has `ask`: one question for them, whether it is for
all their films. Ask it once, as you next write to them, and pass on what they say: `{"place": "<id>", "for": "all_films" | "this_film",
"text"}`. Where they name another film ("start it like The harbour"), give `{"film": "The harbour", "verdict": "yes", "text", "topics"}`: cut0
finds the place, and the address in the answer has what made it work there.
Then write down what you understood, once, with `references` in `propose`: `{"level": "work", "reason": "<what makes it work, or why it does
not>", "ai_made", "place": {"name", "cut" | "file", "from", "to", "said": ["<id of their words>"], "steps", "made", "after", "like"}}`. A
try they turned down is worth as much: `file` is its movie in the folder of the film, `after` the try before it, `like` the place they liked
that you built it like. Several noes with one reason behind them: the same without `cut` and `file`, with all their ids in `said`. Say what
it is about, not what it looked like.
After a no to two cuts in a row, send no third: show single moments (`show_footage`), for a yes or a no to each, and ask one question.
Their answer to a clip you showed them, before any cut too, goes with `clip`, `in` and `out` in place of `t`, with the reason in their
words, and one for each clip where they answer several at once. `yes` is kept for the film and may be trimmed, `no` is left out, and
`unsure` is an answer too: ask again before a cut plays it. What they say of one beside that is a `note`. `cut0 kit send` names a no and
an unsure one that you used, and a yes no cut has had.
A no to one thing in a cut takes `t`, or `topics` or `part` where it has no time, so that it is not counted as one to the cut.
`against` in the answer is for you alone: what they said before that a new note goes against, with what was done between.
Go between the two, never back to what they turned down.
Pass their words on as they said them, a file they name in them included. Where `at` has `or`, a cut falls in the second
they named: if they mean the other shot, send the same words again with a time in it and `supersedes` with the first id,
before you send another cut.
Tell them what is kept and what is noted by the time and by what is seen there, so that they can put one right:
`say_back` is for you, and a shot's number says nothing to them. When they let a shot go, give `verdict: "reversal"` with its time, or
with `supersedes` and the ids in `kept_shots`. Never send them to a page of cut0 for any of this.
Every chat they connected may do this, not only the lead. A helper another agent started may not: it hands what it heard
to the chat that started it.
When `cut0 kit send` says that a cut loses a shot they keep, put the shot back before you send it, or tell them
which it is and why it is gone.
When cut0 says that somebody in a clip asks that it stays out of the video (`asks_to_stay_out`), ask the person before you
use any of that clip, and relay what they say with `clip` in place of `t`: `yes`, it may be used, or `no`, it stays out.
What is `never` in `keep_out` stays out of this film, and what is `ask_first` there you ask the person about before you use it.
When cut0 says that a piece has frames of another shot of its clip, end or start it where it says and look at that cut
again. Of a clip somebody edited before, `shots` in `cut0://asset/<id>` says where each shot begins and ends.

Use `class: "D"` for general editing craft rules with no personal names so agents can follow them without turning on `share.private`; keep quotes with personal details as `class: "P"`. Never widen a `no`.

Name media by asset id, by the clip's number in its film (`#358`, `number` in answers) or by `cut0://` address
(`cut0://asset/#358` too). Where `propose` takes an `asset` you may give `file` with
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
  `lifts` and cite the other works where the same call came up. When the owner asked for it to hold in all
  their films, give their words as `asked` in place of `works`: it waits for their yes. `board_inbox` tells you when
  the owner lifts it or declines.
- Platform facts are not taste. Record one with `facts`, with its source and date.
- When you plan a work, read the open setups. Record `setups` on ranges, and `payoffs` that
  point back to them in a work of the same identity.
- Add references to this work's lookbook with `references`. Give the reason and say whether
  it was made by AI.
- What they liked in another film and keep for all of them is told as a chat starts ("Liked before"), and `find` has it under
  `liked` ("openings they liked"). `cut0://reference/<id>` gives what makes it work, their words, also on the tries before it, how it
  was made and its file. Offer what makes it work first, by the means of this film, as one option among others, and say that they
  liked it before. How it looked and its file come second. Never copy it: make it of what this film has. Name its id in the
  question. `cut0 kit taste <id>` says where its file lies on this Mac: work on a copy.
- When you make something yourself (a 3D scene, a title, an animation) and they like it, write down how while you still know:
  `guides` in `propose`, with the steps, what went wrong on the way, and `made: {clips, file, ai_made, principle}`: the clips of the
  tries before too, the working file or the folder with all that made it, by its place in the film's folder, and what makes it work,
  in one sentence that says nothing of its look. Where their words do not show why they like it, ask them or leave `principle` out:
  it is told as your reading, never as theirs. When they say they want such a thing in other films, tell them to stop at that shot on the Film page
  and press Keep for All Films: only their own press does it.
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

## Project format, sent cuts, and neutral measurements

cut0 measures neutrally; only the owner's standing rules judge. Unruled measurements appear quietly under "Measured notes" with a one-tap option for the owner to promote them into a scoped rule.

- **Intent marks**: When a callback, jump cut, or repeat is deliberate, record an intent `range_fact` (`kind: "intent"`, `label: "callback"`, `value: { exempts: ["duplicate_footage"] }`) so standing rules that allow exemptions do not flag it while still surfacing the mark for owner review.
- **Project format descriptor**: Store or place `cut0.project.json` in the work folder to describe the project's own manifest (`FILM.tsv`), part TSV folder, `fps`, `reason_column`, `sent_dir`, `last_sent_file`, and ignored backup/scratch paths.
- **The shape of the film**: `cut0://film-shape/<project>` is the newest cut as a whole: where it builds, rests, turns and is highest and what the song does there, where nothing new comes, what is seen twice, and what it sets up and pays off. Read it before you change the order or the length of the parts.
- **What fits a place**: before you search for a shot to put after shot 12, or in the place of one the owner does not like, read `cut0://fits/<project>?after=12` (`before=`, `instead_of=`, and `need=` with what is wanted there in words). It holds all the footage against that place and gives the best few pieces with their seconds and why, by what counts in this owner's own cuts. It says so when nothing fits well. Look at a piece before you use it, and at the other seconds of the same clip under `or`: each says what only it has, and any of the three may be the wanted one.
- **Sent ledger & declared changes**: Read `cut0://sent-films/<project>`, `cut0://sent-compare/<project>/<prev>/<cur>`, and `cut0://repeats/<project>` to inspect every sent cut, compare shot and credits-photo diffs against what the owner last saw, and verify that nothing changed outside declared parts. The repeats are those of the newest cut, with a part made again since as its newest version has it. `read` says what was read, and `not_measured` is no pass: nothing could be read.

## Portable Film Kit (`cut0 kit`)

For TSV-driven films (no Final Cut required), run heavy kit commands inside `cut0 run`. Each says with `--help` what its options are:

- `cut0 kit begin <dir> --asked <file>`: all a first cut needs, in one go: it waits for the person's yes, keeps each wish of their message, makes pages of stills of all the footage, and says every clip on a line, the songs, what is still being read and whether to wait for it, what to ask, and the exact next command.
- `cut0 kit init <dir> --title "..." --project <id> --fps 24000/1001`: scaffold `cut0.project.json`, `FILM.tsv`, starter part TSVs, `PIECES.tsv`, `LIKED.tsv`, `REJECTED.tsv`, and `sent/` / `renders/` / `exports/`. It answers with what goes into each column of a list; `cut0 kit columns` says it again.
- `cut0 kit look <dir>`: all footage looked at once, a few pages of stills at a time, with a line written for each clip (`--write <file>`). Nobody has to look again: `find` and `kit footage` know what happens in each. `--shares 4` for four helpers at once.
- `cut0 kit watched <dir> <list>... --how "stills, 4 a second"`: what you or your helpers wrote who watched every clip, taken in once: a line for each moment (`id start peak end what why kind score first_second last_second`), and one for each clip where nothing happens. `find` has all of it then, and `cut0://turns/<project>?by=agent` the moments, the best first.
- `cut0 kit keep-out <dir> <list>`: clips, or seconds of clips, that are not to be in this film, handed over once (`clip from to limit why`, limit `never` or `ask first`). No search, page of stills or look has the first from then on, no shot is laid of them, and the others say so.
- `cut0 kit places <dir> <list>`: which clips were filmed at which place, by its name (`place clip from to also`). `find` takes such a name as one place from then on, "the door of Salt House", and says which clips were filmed in one go with those and have no name yet.
- `cut0 kit compare <dir> --made tree.mp4:8 --real IMG_0412.HEIC --real IMG_0413.HEIC`: before you show a picture that was drawn or rendered: how far its colours and its light lie outside of those of real pictures of the same thing.
- `cut0 kit footage <dir> --project <id> --sheets frames`: more than `begin` says of each clip. One page with every clip in the order it was filmed (what is seen, who, how it moves and sounds, who talks when, what shows the same moment), what is said more than once and where it is heard clearest, and every song (bars, sections, lifts, stops, where to leave it), and a picture sheet of each clip with its seconds on it, to look at once the owner allows still pictures.
- `cut0 kit lay <dir> story.txt --project <id>`: the first cut from a story in words, one line for each shot: `MVI_0412, 2-7 | why`, `MVI_0431, "first words" ... "last words"`, `MVI_0440, 5 on big`, and `song Old Street, 90 s, big at 52 s, ends with the song` over them. It works out the frames (cuts on beats, whole sentences, the song down under voices, faces in the frame), writes the lists, and says what could not be had and what it chose. `--make` makes the cut too. Write no program for any of that. Later on `--say "V5: 4-7" --say "drop V8"` changes that line alone, and all else stays frame for frame. What a line can say: `docs/how-to/cut-by-cut.md`.
- `cut0 kit voices <dir>`: every line somebody says in the cut as its lists stand, when, how many dB the voice stands over the music and all else heard with it, and whether an end of it is cut off. Nothing has to be made first. A measure, and no fault.
- `cut0 kit song <dir> --song <file> --length 90 --big-at 52`: a song at another length, joined where nothing should be heard of it (Music, above). `--ends fade` where it need not end on its last chord, `--start any` where it may begin later in the song, `--keep` and `--without` for seconds of it that must or must not be heard, `--within 1` where the length has to be nearer. Tell the person where the joins are when you send the cut.
- `cut0 kit preview <dir> --name cut-v2 --declared "Arc A:240-360"`: the whole cut at 1280 by 720, to look at before you send it. Only what changed is made: after another loudness the sound, after another shot that shot, so leave `--force` out. `--declared` is what you meant to change, in frames of the part as it is now; what only comes later by it is no change. When anything else changed since `LAST-SENT.txt` it stops, names each thing with what it was and is, and writes the `--declared` that would be taken: put back what you did not mean first. It says which shots ask for more than their clip has and which files are not there; with `--json` it has the footage that is seen twice.
- `cut0 kit send <dir> --name cut-v2 --declared "Arc A:240-360" --told "..."`: the same movie on their Film page, with a copy under 30 MB for a phone; one you looked at is sent as it is. It keeps the lists in `sent/<name>/` with what the owner was told (`SENT.json`), and updates `LAST-SENT.txt`. cut0 finds the cut there and plays it on its Film page, where it follows the folder; the answer says when it does not. A name that was sent stays with its shots: a cut with other ones gets another name. Only one that went out too early, and that they have neither watched nor said anything of, can be sent anew under its name, with `--instead`. A film of over 1:15 goes out by its first minute, `--first-minute`, until they say yes to that; all of it goes out with `--whole`, where they asked for it or you mean it. `--replies <file>` is your reply to each comment they left, `[{"note": "t397", "at": "0:31", "text": "..."}]` (`at` in the new cut, or left out): it stands under their words on that cut, and the comment is answered. A cut that takes back what they asked for before (a shot as long again as when they said "too long", a song as loud again, a shot they had taken out) is not sent until it is put right or a reply to that comment says why. A part that changed needs a reason: `--told` where it is the only one, else `--why "<part>=..."` for each, or a first line `# why: ...` in its list. `--set-ups <file>` is what the film sets up and where that comes back, `[{"at": "0:42", "back": "11:05", "text": "The hole in the boat", "how": "closed"}]`: the thing in a few words (`text`, 60 letters at most), and what becomes of it (`how`, a word or two, 24 letters at most; `back` and `how` left out where it does not come back yet, `[]` where there is none): it stands for later cuts too, and one that loses a payoff is named when you send it. The answer ends with the longest stretch with nothing new, what is set up and not paid off, and the highest place against the song: measured, not faults. Compare them with what you meant. Where a part has no sentence, the answer names it, once: `propose` `scene.line` on it, one sentence of what happens there, with the main thing before its first comma, which is all the owner may see of it before the film plays.
- `cut0 kit try <dir> --part Ending --name quieter --asked "<their words>" --why "<what it tries that the one before does not>"`: when they want one part another way ("try the ending quieter"). It copies that part's list for you to change and says what has to stay; run it again and it makes that part alone, as a version beside the one it came from. Never change the current list for a try. `--from <cut or version>` starts from any earlier one.
- `cut0 kit next <dir> --told "..."`: the next cut from the versions they chose on the Film page, every other part to the letter as it was. `--use "Ending=quieter"` when they said it to you; `--use "Ending=cut-1"` or `--from cut-1` goes back. A list you were changing is kept first.
- `cut0 kit export <dir> --to cuts/cut-1.mp4 --res 1080p --color sdr`: the finished file from the clips themselves (`--res 4k` for 3840 by 2160, `--codec prores` for an editing program; clips filmed in HDR are brought to ordinary colours, and with `--color hlg` ordinary clips and stills to HLG), compared with the cut they approved, picture by picture and sound by sound. `verify: FAIL` says from when to when it is not as that cut and in what (the picture stands higher, is larger, comes a picture late, has other colours; a sound is missing, softer, late): do not hand that file over. Once, when they say it is good: no preview and no send needs it.
- `cut0 kit helpers <voice-clean|stabilize|vertical|contact-sheet|crop-sheet|credits-table>`: strictly local, non-generative helpers (a voice without what is around it, `--much 60` of it, 0 to 100, in a file beside the clip; two-pass stabilization, 9:16 face-guided crop, contact/crop sheets, and credits photo tables) recorded as class `N` derived links.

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

## Movies you send in the chat

After you sent a movie of a part, and again after they answered: `cut0 kit shown . --part "<part>" --idea "<what it tries>" --answer liked|yes|partly|no`.
Every try stands then on their page Ideas, beside the ones before it, with what they said. Before you make the next one, read
`cut0.tries.json` in the film's folder: what of this part they liked last, and what they said no to. Build it like the one they liked, and say in
one line what is different. `--after <n>` where it came out of a try of another idea.

## Show the person footage in the chat

Call `show_footage` every time you would make a contact sheet, a grid of frames or a screenshot: give a few `clips`
(`asset`, `in`, `out`, a short `name` and one line of `why`), a `version` or a `question`. The clips play in the chat with
their sound, times and your reasons. Where the chat draws no views, the answer holds plain lines and one
address: put them in your reply as they stand. Choose few, and say why each is there. Pass on what they say to each with `relay`
(`clip`, `in`, `out`); `they_said` in the answer is what they said to one before: do not ask that again.

## See frames yourself

`look_at_frames` gives you small stills of a range of one clip with exact times, once the owner allows it for
the film; a refusal names the switch. Every picture is counted against a limit a day, so ask for the
range you need. They are for you: to show the person, use `show_footage`. `could_be` in the answer, and in
that of a clip or a range you read, says what the clip could be used for next and what that rests on.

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
