# Keep a shot, lock a part, ask for a shot back

An agent that rebuilds a scene can drop a shot you like without knowing it. Tell cut0 once what has
to stay, and every agent is told before it cuts, and every new version is checked when it appears.

## On the version's page

On the film choose a version and press `Return`. There:

| In hand | Key | What it does |
| --- | --- | --- |
| A shot (`Left` and `Right` walk them) | `K` | Keeps the shot. "Kept" stands beside its time. `K` again stops keeping it. |
| No shot | `K` | Locks the part as it stands in this version. "Locked" stands beside its name in the list. `K` again unlocks it. |
| A shot that is gone | `B` | Shows what will be sent and who gets it. `Return` sends it, with your words if you type any. `B` again takes it back. |

The command at the bottom right is the same act for the mouse. A press on the version's name puts the
shot down. While the movie plays, `K` keeps the shot on the screen.

A version that loses a kept shot shows it first, as "Gone, kept"; one that cuts it short says "Kept,
shorter" under it; one that changes a locked part says "Locked: Changed here" on the right. The worst
of these stands in the top line, and in the version's one line on the film. When you keep more than
half of a version's shots, the pictures show only their times, and "Kept: 30 of 34 shots" stands on the
right. On the film the corner names its part after anything an agent asks: `J` goes to the version,
where `1` asks the shot back and `2` stops keeping it, or locks this version instead and unlocks the part.

## A clip, before there is a cut

An agent shows you clips in the chat, and its answer has an address that opens them in cut0. There the clip in hand stands large,
with its name, its seconds and its day beside it, what is known of it under those, and your answer at the foot:

| Key | What it does |
| --- | --- |
| `Y` | Yes: those seconds are kept for the film. |
| `N` | No: they are left out of it. The small picture is paler. |
| `U` | Not Sure: nothing is settled, and the agent asks you again before a cut plays them. |
| `/` | A note. Words that stand there as you answer are your reason and go with the answer. `Return` sends them by themselves, and changes no answer. |
| `S` | Several at once: `Return` takes the one in hand in or out, `⌘A` takes all or none. One answer, with its words, then goes to each. |

What you answered is saved as you press it, and stands under the small picture. The same key takes it back, and another answer takes
its place. What you told the agent in the chat about one of them stands there too.

`Space` plays the chosen seconds alone. `W` plays the whole clip, and the line beside it has the chosen seconds marked: press anywhere
on it to play from there. A clip whose movie cannot be played says why, and its chosen seconds play still.

A cut that uses what you said no to or are not sure about, or leaves out what you said yes to, says so to the agent that sends it. A
clip you say yes to this way may be trimmed: half of it, or half a second, is enough. Shots of a version are kept on the version's
page instead.

The rest of this page is the same acts as an app or a script sends them.

## Keep a shot

Keep it from the version it plays in, by the number of the shot:

```json
{"op": "keep", "project": "harbour", "version": "b12", "shot": 7, "text": "the gull turns its head"}
```

It may then stand anywhere in the film. Add `"scene"` to keep it in one part. Your words are
optional; add `"class": "P"` to keep them from agents.

What is kept is the range of the clip. A later shot may start earlier or end later; it may not lose
any of the range. A clip no version has yet is kept by its seconds, and with `moment` some of them are enough:

```json
{"op": "keep", "project": "harbour", "asset": "a0123456789abcdef", "in": 3, "out": 9, "moment": true}
```

To let a shot change again, let it go:

```json
{"op": "keep", "project": "harbour", "let_go": "q12"}
```

## Keep something you like for all your films

An opening that took many tries, and is what you wanted at last, is worth more than one film. On the Film page like its shot
with the heart, stop there, and press Keep for All Films. What goes along:

- the clip and its seconds, and whether it stood at the start or the end of the film
- what you said of that shot, up to three notes, and of the tries before it, up to six. None that you kept from agents
- the guide, which is how it was made, step by step, and the working file, such as a .blend, or the folder with all that made it,
  where your agent wrote that down. "No Guide Yet" stands there when it did not. Your agent is asked for it, and Add Guide then
  takes it in
- the principle: what makes it work, whatever it looks like, in one sentence of the guide. "Each thing gets a moment of its own" can
  carry another film, which a second table of 3D things cannot

A chat of another film reads it as it starts: liked before, to offer where it fits and not to copy. The principle comes first, as an
agent's reading that you did not confirm, then your words, then how it was made and its file. It never reads which film it is from,
which clip it is or what else you said there. Once it has asked you about it in a film, the next chat of that film does not begin with
it again. "The kind of opening I liked" finds it at any time.

Your press does this, or your own words in a chat (below). An agent cannot do it for you, and without either nothing of a film is told in
another. All of them stand in Settings, Learned, Kept for All Films, from whichever film you look, with what agents are told of each.
Press Take Back there, or under the shot itself, and it is gone from every other film.

With the press it is one shot at a time. What you say in a chat is of a place, however many shots it has: the opening, the way one part
turns into the next, the ending, or the seconds you name.

### By saying so

"0:04 to 0:20, I love how it opens" is enough. Your agent passes it on, and cut0 has it ask you one question: would you like something like
it in your other films too, or is it only for this one? You are asked once for a place, and not for a plain "yes, take it". "I want this
in all my films" answers it before it is asked. An answer that says neither keeps nothing for other films.

Naming another film does it as well: "start it like The harbour". cut0 finds the opening there, tells your agent what you liked of it and
what made it work, and keeps it for all your films. Where your words do not say which place you mean, you are asked.

### On the page Taste

All Films, then Taste, has every place you liked in any of your films, playing, and under Turned Down what you said no to, by its reason.
Use In says how far one goes: All Films, or only its own. What makes it work is marked as read by an agent until you press Correct and
say it yourself; your sentence then stands in place of it, in every film. Remove takes your yes or your no back.

As an app or a script sends it, by the id of the shot you like, in your own words for what makes it work, and to take it back:

```json
{"op": "keep_for_all", "project": "harbour", "kept": "q12"}
{"op": "keep_for_all", "project": "harbour", "place": "t48"}
{"op": "precedent", "project": "harbour", "kind": "note", "scope": "item", "text": "You hear it before you see it", "origin": "works:t48"}
{"op": "reference", "retire": "z31"}
```

## Lock a part

Lock a part as it stands in a version you are happy with:

```json
{"op": "lock", "project": "harbour", "version": "b12"}
```

Agents may still propose a version of that part. Each one says that the part is locked and what it
changes: shots trimmed, moved, dropped, added or shown in another way. Unlock it with
`{"op": "lock", "project": "harbour", "unlock": "q13"}`.

## A stretch you name in the chat

"0:20 to 0:27 is perfect, don't touch it", said in the chat of a cut you were sent, locks that stretch: it stays whole, as it
is there, wherever it starts. [What the agent hears of it, and how you let it go](notes-from-chat.md#when-a-cut-changes-what-you-said-not-to-touch).

## When a version breaks one

You do not have to find it. Each new version is checked as it appears, whether an agent made it in
cut0 or saved it in a folder cut0 follows. What it breaks is on the version and on its place in the
film: the kept shot that is gone or cut too short, by how much, and what stands in its place. The
agent that made the version is told in its inbox, and `brief` names the version that loses a kept
shot and says whether the film still plays it. The film is the version you picked of each part, or
the newest where you picked none. Nothing is refused: you decide. The fields are in
[HTTP API](../reference/http-api.md#what-a-version-breaks-of-what-the-owner-keeps).

A version can change after you kept a shot of it or locked it: its file is saved again, or its Final
Cut project is changed and read again. What you kept stays as it was, the version is checked against
it like any other, and the keep and the lock say that their version "changed since you said this".

## Ask for a shot back

A version lost a shot, or cut it short, and you want it again as it was. Say which version lost it and
which shot of the version before it was:

```json
{"op": "ask_agent", "project": "harbour", "shot_back": {"version": "b14", "from": "b12", "shot": 3}}
```

For a shot you keep, the keep's id is enough: `"shot_back": {"version": "b14", "check": "q7"}`.

The agent that made the version is told the clip, the range, the shot it goes after and why it was
there. When that agent has gone, or the version came from a folder cut0 follows, the next agent that
reads the film's brief gets it. You do not have to close it: the ask ends when a version plays the
whole shot again. To drop it, send `{"op": "ask_agent", "project": "harbour", "take_back": "k12"}`.

## Who may do this

All of these are owner actions: the board sends them to `/api/owner/begin`, then `/api/owner/finish`. See
[Owner actions and settings](../reference/owner-actions.md). No agent can make one or let one go.
