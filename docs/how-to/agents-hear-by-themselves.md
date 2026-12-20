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

| When | What the chat gets | The most it waits |
| --- | --- | --- |
| it starts, or its history was shortened | the brief: who it is here, your standing rules, what has to stay, what waits for you, how much of each person, thing and place is in the film as it is cut, and [`cut0 run` for heavy commands](limit-heavy-work.md) | 3 s |
| you send a message | what you decided since it last heard, each thing once | 1.5 s |
| it has written a file or run a command | what is wrong with the version it saved: the rule and the time it is broken at, a kept shot that is gone, a locked part that changed, what the film shows twice and what else the checks of a cut find, and the form to give a reason in where the version or a shot has none | 1.5 s |
| its turn ends | the same, whether the preview movie is missing, and [the line for you](#what-the-chat-tells-you) | 1.5 s |
| a helper of it starts or ends | the helper gets your rules and what has to stay, and hears of its own versions; the chat hears what the helper left | 3 s, 1.5 s |

The seconds in the brief are counted on your Mac, from what cut0 saw in each clip. People are "Person 1" and
"Person 2" until you name them, and a name is yours alone unless you share private records.

With a version it saved the chat also gets who and what stands out in it, in two lines at most, once for
each state of it: somebody who is in much of the footage and nowhere in the film, one person far above the
rest, a thing that comes back. They are counts, and no word on whether that is good. When nothing stands
out nothing is said. To turn both off: Settings, Permissions, "Tell agents who and what is in a version".

A version saved without a reason is asked for it in one line, with the version itself as the example:

```
- This version and shots 2 and 3 give no reason. Write them in the file, in this form: "line": "<why this version: what it does that b38 does not>" and, in shot 2, and so in each, "why": "<why shot 2 comes after shot 1>".
```

A shot that was in the version before keeps the reason it had there and is not asked for. Nothing is
refused for it, and the same version is asked for it once.

What does not fit comes with the next answers, your rules, noes, picks and asks first. More than five shots
you keep are one line: how many, in which parts, and the address that lists them.

Nothing new is no words at all. cut0 stopped is the same, at once, but for one line as a chat starts: that
it is not running, and what starts it. After a cut0 that was too slow to
answer the chat does not ask again for a minute. The brief is at most 320 words, with 300 rules and
2,000 kept shots too: what is nearest to the chat's work comes first, the rest is counted, and one
address holds it.

What the checks of a cut find is told in this order: a moment shown twice, in the version or in it and
another part; a cut inside a spoken word; one clip again within a few shots; the sound that falls or
rises at a cut. Each is one line with the two worst places and the address of the rest, and only what the
version before did not have already. A moment shown twice is quiet when the file lists its stretch as
[`meant`](work-folders.md), when you kept both as shots of their parts, or when you gave the version, or
both, the verdict keep. It says what and where, never that it is wrong. Last comes a question, which is
no finding and on no list: the same words said in two clips, which may be two takes of one moment, or
only a saying. With `share.speech` off the chat hears that something about the spoken words is left out,
and no more.

A version is checked when its file is in [a folder cut0 follows](work-folders.md), or when it was made
with cut0's tools. What an agent or a file wrote is always said to be theirs, never yours.

In the desktop app, a chat started in a worktree reads the settings of the main checkout: run
`hooks add` there.

## What the chat tells you

When a turn made something you can look at, the chat ends its answer with one line and one address:

```
Three versions of Opening are ready to compare: http://localhost:4756/#/see/b3-b4-b5
```

The address opens cut0 on exactly that ([what it opens](../reference/board.md#the-address-a-chat-gives)).
Each thing is told once: new versions, a version that was saved again, a question only you can settle.
Several are one line. Versions of a part your film did not have stand in
[a new one](work-folders.md#what-a-file-becomes), and the line says so. A turn with nothing new to look at has no such line, and neither has a version
that is still being made, or that the chat replaced itself before its turn was over. A helper tells the
chat that started it, and only that chat tells you.

What you do there comes back as the answer to it, before anything else the chat hears at its next turn:

```
- You sent them three versions of Opening at 12:40: they picked the second.
- t12, 12:52: the owner picked version b4, ... In their words: "the boat comes first"
```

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
