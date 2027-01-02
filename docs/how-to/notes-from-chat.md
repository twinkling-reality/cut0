# Give notes from your phone, in the chat

You watch the film your agent sent, and answer with times: "3:12 too long, 4:05 keep". cut0 finds the shot
at each time, and a shot you keep is looked for in every later cut. Nothing of cut0 is opened to your phone:
the film and your words go through the chat you already use.

## What your phone gets

`cut0 kit send` makes a copy under 30 MB with a small running clock in the corner. The clock is on that copy
alone: the preview it is made from and the export have none. `--no-clock` leaves it out, for a copy that goes
to somebody else.

## What the agent does with your answer

It passes your words on with `relay`, one verdict for each time you named:

```json
{
  "project": "harbour",
  "version": "cut-v2",
  "verdicts": [
    { "text": "too long", "words_kind": "verbatim", "verdict": "no", "t": "3:12" },
    { "text": "keep", "words_kind": "verbatim", "verdict": "yes", "t": "4:05" }
  ]
}
```

It counts at once. A yes keeps the shot ([what that means](keep-and-lock.md)), and there is nothing to confirm
in cut0. The answer holds `say_back`, a line for each: "4:05: shot 31 in Ending, kept". The agent tells you what
is kept in plain words, so that you can put it right. Where the clips were looked at, the line says in brackets what is seen there and in few
other shots of that cut: "4:05: shot 31 in Ending (lighthouse), kept". An agent that passes on "the horse, that one" sees by that that it has
the wrong second, and sends your words again with the right one, in place of the first. cut0 does not decide that by itself: who asks for a
bridge to the next part means nothing that could be seen. A stretch counts whole: with `"t": "0:20 to 0:27"`, a yes keeps
every shot in it. Where a cut falls in the second you named, both shots are named. The shot
is found in the film you were sent, as it was then, also after newer cuts were made. A time past the end
refuses the whole message, and nothing of it is saved.

A yes has to be to something. "Yes, that one", passed on with no cut, no time and no part, is not kept as it is: the agent is told to ask
you which piece you mean, and gets the newest ones by name: the cut you were sent last, versions you did not turn down, and films in the
renders folder that were never sent to you.

`words_kind` says whose wording it is: `verbatim` where the text is letter for letter what you typed or said, `paraphrase` where the agent put
it into words. Without it nothing is kept. `cut0 call relay`, run from a chat on this Mac, looks for your sentence in that chat and marks it
by itself; where it is not there, nothing goes, and the agent is shown the sentence of yours that is nearest. Only your own wording is
later told in quotation marks. What an agent worded says so, on your pages and in what other agents read.

Your words are kept as you said them, with a file you name in them: "Yes, that is it. Put it here as final.mp4." Two
things are left out. Of a path, its folders, which say where things lie on your Mac. Of the name of a clip in the film, its
ending ("IMG_4418 is too long"), because cut0 tells an agent no file name of a clip and would keep the whole
sentence from it.

When a note went to the wrong one of two shots, the agent sends the same words again, with a time in the other shot and
the first note's id in `supersedes`. A no moves with it and stays a no. Only the chat that passed the note on can
do that, with the same words of the same cut, and only until another cut was sent: from then on the no stays where it is, and
you lift it on the board. A stretch you said not to touch is never moved so.

"Keep" and "don't touch it" are two things. A shot you keep may stand anywhere in the film, next to anything. For
"0:20 to 0:27 is perfect, don't touch it" the verdict is `"lock"`: that stretch stays as it is there, the same shots in
the same order, each as long and shown as it was, right after one another, with the same sound, the song at the same
place of itself. It may start earlier or later when something before it changes. A yes in such plain words ("don't touch
it", "leave it as it is") is taken as a lock too, and `say_back` says which of the two it was.

A no to a shot you keep ("4:05 a bit long") is a note about it, and it stays kept. "Stop Keeping 4:05" stops that: a
verdict `"reversal"` with its time. "You can change 0:22" ends a lock the same way, for the whole stretch, and of its sound alone
[at that place](#when-a-cut-changes-what-you-said-not-to-touch). An agent can take back what you said in the chat, never a shot you kept by
liking it on the Film page.

"I am not sure about 3:20" is an answer of its own, `"unsure"` with that time. It belongs to the clip that plays there, so you are asked
again when a later cut still has it, wherever that is. Your yes or no at its place settles it. Said of a stretch over several shots, or
where no clip plays, it is a note.

## Yes or no to single moments, before there is a cut

A whole cut is much to judge at once. Ask for a few moments first, "show me what you would open with", and answer each:
"the second yes, the third no, he looks away" ([how they are shown](connect-an-agent.md#see-footage-in-the-chat)). The agent
passes each on by itself, with the clip and its seconds in place of a time:

```json
{ "text": "no, he looks away", "words_kind": "verbatim", "verdict": "no", "clip": "a0123456789abcdef", "in": 3, "out": 9 }
```

One answer to several, "the other four are all good", goes as one for each of them, with the same words. "I am not sure about the last
one" is an answer of its own, `"unsure"`, and what you say of one beside that is a `"note"`. The reason you give is kept with the
moment, in your words.

A yes is kept for the film, a no left out of it, and what you are not sure about is asked again before a cut plays it. Every chat reads
all three before it cuts. A cut that plays a no, or that
leaves out a yes no cut has had yet, goes out all the same, and `cut0 kit send` names both to the agent by the clip and the
seconds: it puts that right in a coming cut, or tells you why. A yes may be trimmed: half of the moment, or half a second of
it, is enough. "Keep this shot" of a cut you saw still means the whole of it.

Your newest word on a moment holds, and one on a bit of it leaves the rest as it was. "Forget the second one" is a
verdict `"reversal"` with the same clip and seconds. Where the clips are shown in cut0 you press `Y`, `N` or `U`, for one or for
several ([there](keep-and-lock.md#a-clip-before-there-is-a-cut)). An agent can take back a yes you said in the chat, never what you
pressed. Where you pressed Not Sure, a yes or a no you say in the chat later settles it.

## When you give a rule

"No shot longer than 4 seconds" and "never the same moment twice" are rules. The agent passes them on with the verdict
`"rule"`, and every chat of this film is told them at once, in your words. cut0 checks one from the moment you keep it
yourself: in Settings under Film Rules, with Keep for This Film or Keep for All Films, or with Add Check under Learned.
Until then it says that nothing checks it yet, and what it would catch. An agent makes no check in your name.

## When you say how you always want it

"Never use slow motion in my videos" is a wish for more than this cut. You say it once, and by the next film nobody would
know it. So the agent that passes it on is told to ask you, once: "You said 'never use slow motion in my videos'. Shall
that hold for this film, or for every film?"

- **This film**, or a plain yes: it is a rule of this film from then on, in your words.
- **Every film**: the same, and it waits under Suggested in Settings for one press of yours, Keep for All Films. No agent
  can do that part for you.
- **Neither**: it stays a note, and no agent asks again.

cut0 reads this from your words alone, in English, and only where they are plain: "always", "never", "from now on", "my
videos", "I hate zoom transitions". What you say of one shot, one clip or one part is never asked about, and neither is
"never cut this". When no agent asked you, or you did not answer, what you said waits under Suggested in your words, the five
newest at most. A chat that starts is told how many wait there, and not what they say.

A chat can also forget to pass on what you type. After five messages of yours with nothing passed on it is told so, once,
and to pass on what you want, like or do not want. cut0 counts the messages for this and does not read them. It needs a
program that tells cut0 of each message: Claude Code, Codex and Gemini do.

## When you say the same again and again

"Too short" of a face at the lake, "longer please" of one in the car, "stay on this" at the end: from the third or
fourth time on, in two cuts at the least, the agent hears it before it makes the next cut, with your words and the shots that are as short
as those were. It is not a rule, and nothing is stopped by it.

You need not say it. A cut you open in Final Cut Pro and change there counts the same, once cut0 [reads that library](final-cut-library.md): "You
made three shots with a face in them longer."

Once it is clear what those shots have in common, the agent asks you: "You asked three times for longer shots with a face in
them: in Lake, in Car and in Evening. Shall that hold for this film?" Say yes, and it is a rule of this film. The agent
passes your words on with the suggestion they answer:

```json
{ "verdict": "rule", "suggestion": "long:here:more:face", "text": "yes, do that", "words_kind": "verbatim" }
```

Only a plain yes makes it one. "Yes, but not the kids" is refused, as is "yes, the first one", which answers something else;
the agent passes that on as your own rule or as a note.
Where cut0 [hears the chat](claude-code-sessions.md), your yes has to be in it, typed once there was something to ask, and not taken back with what you type right after it. You see the rule under
Rules in cut0, with the yes the agent passed on, and drop it there. Only there you put it to all your films. Say no,
and no agent asks again; what you said is still told to them. The question also waits for you under Rules.

When you say the opposite of a rule twice, the agent is told so and asks whether it still holds, and it stands with the rule
in cut0, under Since then. The rule stays until you drop it.

## When somebody in a clip asks to stay out

Somebody says on camera that something is not for the video. The agent hears that it is said, not the words, and asks you
before it uses the clip. It passes your answer on with the clip instead of a time:

```json
{ "text": "she is fine with it", "words_kind": "verbatim", "verdict": "yes", "clip": "a0123456789abcdef" }
```

A yes means that the clip may be used, and it is never asked again. A no means that it stays out: from then on the agent
reads that with the clip, and hears it of every cut that has it. An agent can make a yes a no. Only you can take a no back,
in cut0. With `in` and `out` beside `clip` it is another answer:
[to those seconds alone](#yes-or-no-to-single-moments-before-there-is-a-cut).

## When a note goes against an older one

You said "longer" of the first cut and "too long" of the second, on the same shot. You see nothing of it. The agent gets
both, with what was done between: "at 0:05 of cut-1, they said "longer". It was 2 s then and is 7 s now: what they want
lies between 2 and 7 s." So it does not go back to what you turned down before. It gets the same for a note against a
shot you keep, a stretch not to be touched, and a rule of yours. It comes with the answer of `relay`, in `against`, or
with its next message where you wrote the note on the Film page.

cut0 reads this from plain English words alone: longer and shorter, louder and quieter, faster and slower, take it out and
put it back, more and less of one thing, brighter and darker, closer and wider, earlier and later. The two notes have to be of the same
shot, or of the whole film. Where that is not sure, nothing is said: of 80 pairs in the words people use at will, it told
22, and none wrongly. The agent then has the notes themselves, as before.

## When a cut changes what you said not to touch

Such a cut does not reach you without a word. The agent is told as it saves the list: what is not as it was ("the order is now V6, V5 and
V7", "under it A1 plays from 2 s later in its file"), and the rows to put back, with the places they need now.
`cut0 kit send` stops before it makes anything, with the same rows whole, and with what the agent
relays once you let the stretch change: the verdict `"reversal"` with its time and the `version` you said it of. The agent puts the rows back,
takes out what was not there, or asks you. Where it has to be so, it sends the cut with a reply to what you said (`--replies`): on the Film page you
then see the cut with your words at their time and under them what is another and why, and the last word is yours. No other note ends a lock, but the same said again of a later cut takes its place. That the stretch only starts at another time is one line, and stops nothing.

You said "0:20 to 0:27 is perfect, don't touch it", and two cuts later "at 0:27 the music is too loud again under what is said". That is of the sound
at one place of it. The agent passes it on as a `"reversal"` with `"lets_go": "sound"`: the sound may then be another there, in the shot you
named with what is said in it and a second beside it, and the pictures and the rest of the sound stay held. Words of the sound alone are taken that way also where the
agent does not say so, and `say_back` gives the seconds. A time is good to a second or two: where nothing is held at 0:27 and the stretch
ends there, the stretch is meant, and `say_back` says so.

What it was is read from the lists that were sent with that cut. Where they are gone, nothing can be compared: the cut is
sent, and `cut0 kit send` says so. A title laid over it, another ready-made movie in its
place, another level and a new sound under it count too. Of a version file that does not say where its sound lies, only
the pictures are compared.

## When a cut takes back what you asked for

You said "too long", the next cut had the shot shorter, and three chats later somebody lays the part out anew with the shot
as long as before. The agent hears that as it saves the list, with your words, how long the shot was then, how long it is
in the newest cut and how long it is now. `cut0 kit send` stops until the shot is as you asked, or until the agent says why it is
not in a reply to that comment (`--replies`), which you read under your own words.

It works for what a list can show: how long a shot, a part or the film is ("4:20 at the most" counts from then on, until you
name another number), how loud the song or the voice lies in a part, and
whether a shot you had taken out is back, or one you wanted back is gone. Your newest word on a thing counts, and an older one
as far as it does not go against it. What was never done and is further from what you asked by now is told and stops a cut too. A version of a part you chose since holds what it has, and a whole earlier cut you go back
to is told and stops nothing.

cut0 reads plain English words for this. What you say in another language or in a roundabout way ("stay with her") goes the
way the agent took it: its reply says that it made the shot longer, the cut it came with has the shot longer, and from then on
that is what you asked for. While something you said there of the newest cut waits for an answer, it stops no cut.
Where cut0 cannot read what you said of a shot since ("I liked this more the way it was"), a cut that has the shot as before goes out with a reply
to that comment which says so.

## When a later cut loses the shot

The agent hears it as it saves the list. `cut0 kit preview` and `cut0 kit send` say so in their answer, and the Film page shows the shot first in the comments,
with where it was. The cut is made all the same. Ask for the shot back, or stop keeping it, in the chat or there.

A shot you liked while a version of a part played on the Film page, and that no cut has had, is not lost. The answer of
`cut0 kit preview` and `cut0 kit send` names it all the same, so that your agent can put it in a coming cut: "Liked, and
not in this cut: shot 2 of A slow lake (b12), a version of The lake". Once a cut had it, a later one without it says so.

cut0 can watch over a shot only where it has the clip. Where it has not, the line says that instead.
