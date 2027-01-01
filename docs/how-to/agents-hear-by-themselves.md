# Let a chat hear cut0 by itself

An agent that has to remember to ask cut0 mostly does not. With this on, its program asks for it: the
chat gets what you decided, what is wrong with a version it just saved, and a short brief when it
starts. It is off until you turn it on for a chat.

## Claude Code

The short way is to tell the agent to [use cut0](connect-an-agent.md#tell-the-agent-to-use-cut0) in the folder:
this is one of the things that one press turns on. Or by hand:

[The line that connects a chat](connect-an-agent.md#connect-a-claude-code-chat-with-a-line-to-paste) gives the chat cut0's
tools. Then `cut0 hooks add <chat>`, behind it on the same line, shows what it would add and in which file,
and adds it only when you answer `y`:

```
.claude/settings.local.json in the chat's project
```

It holds for that project alone. Everything else in the file stays. No key is in it: cut0 keeps the
chat's key in its own key folder while this is on ([what that means](../explanation/security.md#a-chats-key)).

```sh
node bin/cut0.mjs hooks show <chat>      # print the lines, change nothing
node bin/cut0.mjs hooks add <chat>       # in the project's folder; --yes answers y
node bin/cut0.mjs hooks remove <chat>    # takes all of it out again, and the key with it
```

For a chat connected before, or connected before cut0 was last started, `hooks add` asks you to connect
it again: say "Use cut0 for this film" in it and press Connect at the link it gives, or run `cut0 connect
--lane <name>`. Its old key ends, so paste the line that prints in its folder and restart it.

The lines belong to the folder a chat is started in. A chat started somewhere else and working on that
folder's files does not hear cut0: start it in the film's own folder.

| When | What the chat gets | The most it waits |
| --- | --- | --- |
| it starts, or its history was shortened | the brief: who it is here, your standing rules, [what you ask for again and again](notes-from-chat.md#when-you-say-the-same-again-and-again), what you [loved in another film](keep-and-lock.md#keep-something-you-love-for-all-your-films) and nobody has offered in this one, how many [suggested rules](notes-from-chat.md#when-you-say-how-you-always-want-it) wait for your answer, what has to stay, what waits for you, how much of each person, thing and place is in the film as it is now, and once a cut was sent [where the film stands](#where-the-film-stands); and [`cut0 run` for heavy commands](limit-heavy-work.md) | 3 s |
| you send a message | what you decided since it last heard, each thing once, or after five messages of which it passed on nothing that it is to pass on what you want | 1.5 s |
| it has written a file or run a command | what is wrong with the version it saved: a stretch you said [not to touch](notes-from-chat.md#when-a-cut-changes-what-you-said-not-to-touch) that is not as it was, with the rows to put back, a thing you asked for that the newest cut has and this version [takes back](notes-from-chat.md#when-a-cut-takes-back-what-you-asked-for), the rule and the time it is broken at, a kept shot that is gone, a locked part that changed, what the film shows twice and what else the checks of a cut find, and the form to give a reason in where the version or a shot has none | 1.5 s |
| its turn ends | the same, whether the preview movie is missing, and [the line for you](#what-the-chat-tells-you) | 1.5 s |
| a helper of it starts or ends | the helper gets your rules and what has to stay, and hears of its own versions; the chat hears what the helper left | 3 s, 1.5 s |

The seconds in the brief are counted on your Mac, from what cut0 saw in each clip. People are "Person 1" and
"Person 2" until you name them, and a name is yours alone unless you share private records.

With a version it saved the chat also gets who and what stands out in it, in two lines at most, once for
each state of it: somebody who is in much of the footage and nowhere in the film, one person far above the
rest, a thing that comes back. They are counts, and no word on whether that is good. When nothing stands
out nothing is said. To turn both off: Settings, Permissions, "People and Places".

A version saved without a reason is asked for it in one line, with the version itself as the example:

```
- This version and shots 2 and 3 give no reason. Write them in the file, in this form: "line": "<why this version: what it does that b38 does not>" and, in shot 2, and so in each, "why": "<why shot 2 comes after shot 1>".
```

A shot that was in the version before keeps the reason it had there and is not asked for. An edit list
(`.tsv`, `.csv`) gives its reason as its first line, `# why: ...`. The version is kept either way. It is
asked for once as it is saved, and again as each turn ends until the reason is there.

Words that could be said of any version ("new version", "updated as asked"), the version's own name and the
reason of the version before, word for word, count as no reason: the line says which it is. A version an
agent saves through cut0 itself (`propose`, `cut0 kit try`, `cut0 kit send`) is refused for one, with the
form to give it in.

What does not fit comes with the next answers, your rules, noes, picks and asks first. More than five shots
you keep are one line: how many, in which parts, and the address that lists them.

Nothing new is no words at all. cut0 stopped is the same, at once, but for one line as a chat starts: that
it is not running, and what starts it. A cut0 that was too slow to brief it as it
starts says so in one line too, with the command that waits for the brief (`cut0 brief --wait`). After a cut0 that was too slow to
answer the chat does not ask again for a minute. The brief is at most 320 words, with 300 rules and
2,000 kept shots too: what is nearest to the chat's work comes first, the rest is counted, and one
address holds it. A third of the room for your rules is for those that hold for all your films, however many this film has
of its own, and each of them says so ("for every film of theirs"). Once a cut was sent it is one page, under 1,200 tokens
after 300 notes as after two.

First of what is found in a version stands what is on the list of what stays out of the film, with the reason and the shots it is in: what is never to be
used with each version that has it, and what you are to be asked about first once ([what stays out of a film](../explanation/media.md#what-stays-out-of-a-film)).

After it stands a clip in which somebody asks that it stays out of the video: the clip, the
seconds, the shots it is in, and that you are to be asked. It comes with each version that has the clip until you have said
whether it may be used ([who asks to stay out](../explanation/media.md#somebody-asks-that-it-stays-out)).

After it stands a piece with a few frames of another shot in it: of a clip that was edited before, it
runs on into the next shot, or begins in the shot before. Each is named, up to eight, with how many frames and
the time and the frame of the clip to use instead ("shot 14 (0:32.1) has 3 frames of the next shot at its end:
end it at 3.625 s (frame 87), or play 2.5 to 3.625 s"). A piece that has much on both sides of a cut in its clip
is taken as meant and not said. While cut0 still reads the clips for this, the chat hears that it is not known
yet, and what was found once it is ([the shots inside a clip](../explanation/media.md#shots-inside-a-clip)).

What was put on the footage before it came here is told in one line, last of what the checks count: "a1... has
subtitles at the bottom from 0.3 to 9 s, seen in shot 2 (0:02.0)". It is said as something to know and no fault, once
for each clip in a version and its later ones ([what was put on a clip](../explanation/media.md#what-was-put-on-a-clip)).

What the checks of a cut find is told in this order: a moment shown twice, in the version or in it and
another part; a cut inside a spoken word; one clip again within a few shots; the sound that falls or
rises at a cut; a laugh or an answer that is cut off, to look at. Each is one line with the two worst places and the address of the rest, and only what the
version before did not have already. A moment shown twice is quiet when the file lists its stretch as
[`meant`](work-folders.md), when you kept both as shots of their parts, or when you gave the version, or
both, the verdict keep. It says what and where, never that it is wrong. Last comes a question, which is
no finding and on no list: the same words said in two clips, which may be two takes of one moment, or
only a saying. With `share.speech` off the chat hears that something about the spoken words is left out,
and no more.

Where a version shows nothing between two of its shots, which no title, piece or stretch listed as `meant` covers, the
chat hears where and for how long, which shot beside it can run on, and at most two clips that could stand there: filmed
within 10 minutes of a shot beside the hole, long enough, with nobody speaking, and not in the film yet.

```
- Nothing is seen for 3 s at 0:04, between shot 1 and shot 2. Shot 1 can run on (its clip has 12.5 s more); a0000000000000062 0 to 3 s (filmed 3 minutes from shot 1, not in the film yet).
```

A version is checked when its file is in [a folder cut0 follows](work-folders.md), or when it was made
with cut0's tools. What an agent or a file wrote is always said to be theirs, never yours.

In the desktop app, a chat started in a worktree reads the settings of the main checkout: run
`hooks add` there.

## Where the film stands

A film is made over many chats, and none of them saw what the others did. So a chat that starts after a cut was sent
hears, on one page:

- what the film is about, its parts and its songs, the newest cut, how long it is and what you were told of it. A plan of the
  story says when it was made. Where a day went by and neither a version nor a cut since has a part of it, it comes after the
  newest cut, and the chat asks you whether it still holds;
- what you said of that cut, each with its time, its shot and the clip, and what the lists have made of it by now;
- what the last chat left unfinished: a list that is not as the cut has it, a version of a part it tried or began, a
  question you have not answered. It writes no report for this. Where its program keeps a list of steps, and you share
  private records with agents, the step it was at is told too;
- what you said of an earlier cut and nobody answered, with where that shot is now. Words said in anger ("what the hell is
  this") are not told as a task: beside them stands the rule you gave in the hour after, or the one that has the same words in it,
  and where there is none the chat asks you what should hold from now on;
- your rules. Where two are about one thing, the newer one, with the older one behind it;
- what you asked for of the film as a whole ("begin with the empty beach"), also after a cut had it: the next one has to have it
  too. A chat that starts before any cut was sent hears this as well, and so does a helper;
- what has to stay, and where that is in the newest cut;
- what was tried and what you said to it, and what you answered and turned down, so that it is not asked or made again;
- what to do next. After your no to two cuts in a row that is not another cut: the chat shows you single moments, for a yes or a no
  to each, and asks you one question. A cut you said nothing of, while two hours or more after it was sent you spoke of single
  moments of this film, is called probably dropped: the chat asks whether you still want it and changes nothing in it until then.
  Your silence alone is never taken for a no.

What does not fit is counted, with one address for all of it:

| Address | What it has |
| --- | --- |
| `cut0://so-far/<film>` | the page itself, for a program that does not hear by itself. `cut0 brief` prints it too |
| `cut0://so-far/<film>/said` | what you said, cut by cut, and what became of each. `?cut=<name>` for one |
| `cut0://so-far/<film>/shots` | what you want of each shot of the newest cut: "longer" and later "too long" leave a length between the two. `?part=<name>` for one part |
| `cut0://so-far/<film>/tried` | every version of a part that was tried, why, and your words to it |
| `cut0://so-far/<film>/decided` | what you asked for of the film as a whole, what you answered, what you turned down, your rules. `?about=<words>` finds what is nearest to a question |
| `cut0://so-far/<film>/left` | what was begun since the newest cut and is in none |

A chat that puts a question to you on the board like one you answered before gets that answer back with it, and says for itself whether it settles this one.
It is the same with an idea you said no to, as a question and as a version of a part that a chat begins with `cut0 kit try`: your no
is told with it, in your words. cut0 goes by the words alone, those of your no, of the question it answered and of what the version
you turned down was to do. So it does not find the same idea in other words, and it decides nothing: you may want it by now. A no
to one shot or one clip is not told this way.

Nothing on the page is written by hand. It comes from your words as they were passed on, the lists of each cut, the
versions that were tried and the board, so a note that was never passed on is not in it. That is why every chat is told, as
it starts and in the list of cut0's tools, to pass each wish of yours on before it works on it, also before there is a cut.

## What the chat tells you

When a turn made something you can look at, the chat ends its answer with one line and one address:

```
Three versions of Opening are ready to compare: http://localhost:4756/#/see/b3-b4-b5
```

The address opens cut0 on exactly that ([what it opens](../reference/board.md#the-address-a-chat-gives)).
Each thing is told once: new versions, a version that was saved again, a question only you can settle.
Several are one line. A cut that the chat sent with [`cut0 kit send`](cut-by-cut.md#see-it-then-send-it) is one line too, with
the address of the film (`cut-2 is ready to watch: http://localhost:4756/?project=weekend`), and its parts are not told beside it. Versions of a part your film did not have stand in
[a new one](work-folders.md#what-a-file-becomes), and the line says so. A turn with nothing new to look at has no such line, and neither has a version
that is still being made, or that the chat replaced itself before its turn was over. A helper tells the
chat that started it, and only that chat tells you.

Nothing you said no to is given to you again. Your no to a cut is one to every part and version it plays, and your no to a
version is one to that version. What was made before that is not given to you either, unless a cut sent since plays it. The
chat is not told what is wrong with any of it by itself. A version saved after your no counts as new once it is another cut
or sounds another way. A no to one thing in a cut ("the music is too loud", or a no at a time in it) turns down no cut. Where
a chat asks about such a version with `cut0 check <version>`, it hears first that you said no, and in which words.

As its turn ends a chat also hears of finished films in the renders folder that were never sent to you: the newest three by name
and time, and how many more there are, once for each chat. That is for folders you have turned on for this film. The movie of one
part or one version is not among them, and neither is a try or a film that is still being written.

What you do there comes back as the answer to it, before anything else the chat hears at its next turn:

```
- You sent them three versions of Opening at 12:40: they picked the second.
- t12, 12:52: the owner picked version b4, ... In their words: "the boat comes first"
```

## Codex, Gemini CLI, Cursor, Zed, Antigravity, Claude Desktop

One press connects them too, each through its own hooks or with the answers of the tools it calls: [In another
program](connect-an-agent.md#in-another-program). None of them can be woken as below.

## Any other agent

Give its program the chat's key in `CUT0_LANE_TOKEN`, and have it run three commands and put what they
print in front of the model:

| When | Command |
| --- | --- |
| a session starts, or its history was shortened | `cut0 brief --session <id>` |
| before each turn | `cut0 inbox --session <id>` |
| after a step that may have saved a version | `cut0 check --at step --session <id> <files>` |
| at the end of a turn | `cut0 check --at end --session <id>`: what is wrong, and the line for you |

- `<id>` is any name that stays the same for one conversation, so that nothing is told twice.
- A helper adds `--helper <its id>` to each; `cut0 brief --helper` by hand prints the part a parent can
  pass on.
- Each prints nothing when there is nothing to say, and ends within the times above.
- An agent that runs none of them has the line for you in the answer of `propose` (`for_person`), with all
  it has made in that turn.
- `cut0 check <file or version>` with no `--at` says everything about one version, as often as it is asked.

The three are also calls on the JSON API ([the calls](../reference/http-api.md#what-a-chat-hears-by-itself)).

## Wake a chat that has finished

A decision of yours reaches a chat at its next turn. To have it start a turn by itself, turn that on for
the chat: in Settings, under Chats, choose the chat, press Return, and at "Your answers start its next
turn" pick On. It is there once the chat hears cut0 by itself. A turn costs what a turn costs, so it is
off at first and holds to a number a day, 5 unless you set another in the same place. It is an owner action:

```json
{"op": "chat_wakes", "project": "my-film", "lane": "chat-1", "on": true, "most_a_day": 5}
```

Only what you decided yourself wakes it: a pick, a no, a rule, a question to it. Decisions less than
20 seconds apart wake it once. What an agent did, or reports you said, never does. It works for a chat
that is open in Claude Code with this page's lines in its project.

The number holds for the chat as a whole: open in two windows, a decision that wakes both takes two. Once
it is used up, a decision is heard at the next turn. Disconnecting the chat ends this at once, and when you
connect it again it is off until you turn it on. So it is for a chat you let hear of all films.

## Who has heard what

In Settings each chat says whether it hears cut0 by itself and when it was last told something.
`GET /api/board/told?project=<id>` lists your last decisions, with the chats that heard each, when and
how, and for the others whether they hear it at their next turn, when cut0 wakes them, or only when
they ask.
