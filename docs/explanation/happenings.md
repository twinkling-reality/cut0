# Happenings

A happening is what was filmed in one go: clips that follow one another closely, at one place. It is what a person
remembers of a day ("the kite crashed"), and what a story is ordered from. A trip of 400 clips has about 40.

## Which clips belong together

cut0 works it out from what it measured, again whenever footage is added:

- **The rests between clips.** The rests of a film are of two kinds: those between two takes, and those between two
  things. Where the line between them lies is worked out from the film, and then from each day by itself, for one person
  films every few seconds and another every few minutes. The clocks of several cameras are put right first; a clock that
  would move by a minute or more counts only where three pairs of clips bear it out.
- **The place**, where the clips say one.
- **The pictures.** Two clips a few minutes apart that look alike stay together, and two that look wholly different do
  not. How alike is alike is held against the film's own neighbours. This needs the search by pictures to be set up;
  without it only the times and places count.
- Takes, a pause of up to a quarter of an hour, and takes again are one happening where the pictures on both sides are as
  alike as those of neighbours are.
- One or two clips alone go to the nearer neighbour, unless they are far off, elsewhere, or look wholly different.
- One of more than 32 clips falls apart where its pictures or its place change for good.

A clip that is there in several files counts once. A clip that says no time goes by its number between the clips of its
camera that do, or to the happening it looks like, in the order its numbers count up; else such clips are happenings of
their own, and cut0 says that their time is not known.

A happening has a name (`hp` and ten letters) that stays when clips are added, before, in or after it.

## Looked at once, known for good

What was measured says "kite, grass, sky". That the kite crashed and what they did then somebody has to see. So the footage
is looked at once: [`cut0 kit look`](../reference/cli.md#kit-look) shows an agent one happening after another in rows of
stills, and keeps a line for each clip: what happens in it, at which second, how it is filmed, words for things in it, what is
wrong. An agent without a shell uses the tool `look_at_happenings`. Every chat after that has it.

- The words of a line are the word of whoever wrote it, and say so: `agent`, `person`, `cloud` for a cloud model that was shown stills
  of the clip, with its name, or `local` for the model on this Mac. The person's stand over an agent's, an agent's over a model's, and
  the cloud model's over that on this Mac. What is taken back brings back what stood under it.
- A clip of which only a model wrote counts as not looked at.
- Looked at is not understood: these are stills. How well each happening is known stands beside it in `known`, as four marks
  ([How well footage is known](media.md#how-well-footage-is-known)).
- What was written of a happening comes with its clips: `find`, `cut0://moments`, `cut0://speech` and `cut0 kit footage --json` have `happenings`, each once,
  with `title`, `what`, `feels`, `good_for`, `comes_back`, `place`, `best` and `moments` (the second in a clip at which something happens). `written_by`
  says who wrote it, one name where it is the same for all and else one for each field: "the person", "an agent" or "this Mac". `here` are the clips of that
  answer which belong to it. A happening nobody wrote anything of is left out.
- What is seen in a clip goes with it wherever clips are chosen: search, laughs, moments, what fits a place, and which seconds to take.
- What is new in the footage is all that is left to look at later. Where to go on is kept nowhere: it is what has no words.
- In a search the title of a happening weighs most, and of its clips those stand first whose own line has the word too. How it feels, what it is good for,
  what comes back and the place are searched as well, and count less than the line of a clip. A happening that is about a word, with it in the title
  and in the lines of several clips, goes before one that says it in passing. A word that names another thing where it stands (a bank card, a
  rubber band) counts little, and of "playing cards" the cards say more than the playing. Where two happenings fit about as well, the
  pictures say which is meant, if [they can be searched](media.md#asking-the-footage) on this Mac. `test/find-scenes.test.mjs` measures it on a made film full of such words.
- A search looks at these lines before it looks at the labels of the pictures, in everyday words too: "falls into the water" finds
  "slips off the jetty and lands in the lake" ([Asking the footage](media.md#asking-the-footage)). A label or a claim that says in words what
  happens at some seconds is read with them.

## Where nobody looks

With `look.here` on (Settings, This Mac, "Describe on This Mac"), the model on this Mac fills the same form: the
strongest clip of each happening first, so that all of the film is known early, then two more of each, then the rest. It works
while nothing else is to be done and the Mac has room, one clip at a time, and lets the model go whenever something else waits.
What it writes says that it is the model's, a happening it wrote of still counts as not looked at, and what an agent or you
write lies over it. It gets no clip that is held back, and the free seconds alone of one that is held in part. The model is
the one that `cut0 doctor` lists under local clip descriptions; without it nothing is begun.

## Who is in it

Without a name somebody is how they look: "the bald one in orange" is `P1` in every line. A line that describes somebody and
names no key is taken for the one it can only be: of the people of that day by one thing (their hair, their hat, the colour they
wear), of another day by two. Where it could be two of them, nobody is named. When you say who it is, once, every line says the
name. A name you give on the page is yours: an agent reads how they look, until you share what is private.

`cut0://presence/<project>` counts from these lines too who is seen how long, and who least. Where faces are looked for, those
count, and the lines add to them only people the faces know by the same name.

## What only you can tell

Some things are in neither the picture nor the words: why everybody laughs, what a joke is about, who the man in the red hat is.
cut0 asks you those, one short question at a time, with the clip playing beside it. It asks what a friend who edits this film would
ask, and only where your answer changes what goes into the film:

| It asks | When |
| --- | --- |
| What others need to know to get a joke, or to understand a moment | A [moment](media.md#moments) is a joke, or nothing in it brings its turn about, and what has to be known first is something of its own: a name, something that happened earlier, or a rule. "They are friends" is none |
| What is said | A line stands right before a laugh of several people, or brings a turn about, and at least two words that say something are still unsure after cut0 heard it a second time. A line of everyday words is never asked about |
| What is funny | Several people laugh for a second and a half or longer, the seconds were seen in motion, and no line and no turn comes before it |
| Who somebody is | Somebody without a name is in one of a hundred happenings and in three at least, or in the cut and in another happening too. Whoever only passes by is not asked about |
| Whether there is a story to a thing | Somebody who looked said that it comes back, it does so as often, and in two happenings or more something happens to it: it is given, lost, passed on or laughed about. You see the three clearest clips at most. What is only worn or held is not asked about |
| What an agent wrote | It added a range fact of the kind `question`: the label is the question, `value` may have `quote` and up to three `answers` |

Whether several people laugh is told by their voices where cut0 can tell those apart, and else by how many are in the picture: three
or more. That is a guess, and it only decides whether you are asked.

All but the last are asked only of clips that are worth something: the cut plays them, you kept them, they are the best of their
happening, or somebody does something because of what turns in them. At most ten questions are open for a film, and of one kind no
more than four. What the film plays comes first, then what you kept. No more than five are offered in half a day, and the number you
see is the number of those. Where nothing is worth asking you are asked nothing.

A clip has one question at most, and a question is about one clip and its copies. It is about several clips only where one person or
one thing is in all of them, or where an agent asked the same of several. Of a person or a thing you see three clips at most, the
clearest first, and of a person from different days where there are any. Your answer counts for all clips of that person. The same words in two clips
are two moments. Nothing is asked about what is held back.

Your answer stands with the clip as your words, with the time, in every film that uses the same file. The clip then counts as
Confirmed by You, unless the question was about a person or a thing. Agents have it as `person_says` with the clip, the moment and
the happening, and a search finds it. An answer about spoken words is as private as those words, and a name as private as a name:
an agent that may not have them is told only that you answered. While a question is offered to you agents read it as `waits_for_person`,
with the line that they are not to guess at it. One you skipped comes back only once something new is known of it.

## Who may see what

The grouping is the same for you and for your agents. An agent is told only of the clips it may see: a clip you hold
back is not in the list, a happening whose clips are all held back is not there, and words that were written from a clip
you held back since are not told.
