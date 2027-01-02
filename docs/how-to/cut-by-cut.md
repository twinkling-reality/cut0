# A film, cut by cut

What a line of the story can say, how a cut is made, looked at and sent, what to do with the person's comments, and the
finished file. [Make a film](make-a-film.md) is the short way through; this is for when you come to one of these.

Below, `cut0` is short for `node <the cut0 folder>/bin/cut0.mjs`, `<film>` is the id that `cut0 kit begin` said,
and every command that makes a movie goes behind `cut0 run`, which keeps this Mac from running out of memory:
`cut0 run cut0 kit preview .` Every one of these commands says with `--help` what its options are.

## More of the footage than the first page says

- `cut0 kit footage . --project <film> --sheets frames`, also behind `cut0 run`: everything that was measured of each clip, with
  the file and the id that your lists take, then the bars, the sections and the places of each song. In `frames/` is a sheet of
  stills for each clip, up to 24 of them: the number on a still is its second. `--day 2026-07-04` is one day of it. With `--json` each clip says
  what happens in it and who saw it, and `happenings` how each feels, what it is good for and what comes back.
- One shot, later on: `cut0://footage/<film>?q=<a sentence>` ("two people by the water, quiet, not used yet").
- What the film leaves of the clips it uses, for bloopers, or where a shot is to be longer: `cut0://ledger/<film>?view=around`
  gives of each clip what is played and which seconds are left, without those they said no to.

## The shots, in words

Write the film down as a story: one line for each shot, with the clip, what of it, and why it is there.

```
song Old Street, 90 s, big at 52 s, ends with the song
# Before it opens
MVI_0412, 2-7 | she lights the oven
MVI_0431, "My father" ... "at four in the morning" | what she says of him
# The door opens
MVI_0440, 5 on big | the door opens as the song gets big
MVI_0466, 2-9, long, fade 2 s | the street is empty again
```

`cut0 kit lay . story.txt --project <film>` works out the frames and writes the lists, one for each part, under `film/v1/`:
every cut on a beat, each sentence whole, what has to land on its place, the song down under the voices and up again after
them, the faces of an upright clip in the frame, all of it as long as you said. Do none of that by hand or with a program of
your own. It picks no clip. The answer says first what could not be had, then what it chose where you said nothing, each with
the reason and with the words that change it. `--make` makes the cut in the same call.

After the clip, in any order, with commas between. Say only what matters: the rest is chosen, and told to you.

| | |
|---|---|
| what of it | `3-9` these seconds are good: the shot is as long as its place in the film, and stays inside them while they are enough. `from 3`, `to 9`, `has 5.5`: a moment it has to show. `"My father" ... "in the morning"`: these words, heard whole; `"My father ..."` to the end of the sentence |
| how long | `2 bars`, `4 beats`, `3 s`, `long`, `short` |
| on what it lands | `5 on big`: second 5 of the clip where the song gets big. `starts on the second stop`, `ends on 0:52`. Places of a song: `big`, `stop`, `drop`, `lift`, `quiet`, `end`, or `song 61.5` |
| what is heard | `hear`: the clip's own sound, which is off under a song and on without one. `silent`. `12 dB over` the song. A voice `1 s early`, before its picture, or one that `runs on 1 s` over the next |
| how it looks | `dissolve`, `fade 2 s`, `speed 50`, `closer 120`, `fit` for the whole picture with bars, `keep left`, `crop bottom 12` |

Lines of their own: `hear MVI_0431, "My father ..."` is a voice over the shots that come next. `black, 1 s`.
`? the sky, 3 s` holds a place open for a clip you still look for. `song <file>`, with
`big at 52 s` or `from 12 s` to say where it lies, `ends with the song`, `voices 12 dB`, `at -3 dB`, `cuts on bars`; a second song goes before
its first shot, and `no music` ends one. A film that ends with a song of another length has the song joined
where the same music comes again, some of it left out or played twice; the answer says where, and how likely that is heard. `film 25 fps`, `film upright`, `film title "Lake weekend"`. A film to one song needs one part.

**To change it, say the line again**, by the name the shot has in the answer: `cut0 kit lay . --say "V5: 4-7" --say "drop V8"`. Only
what is new in it has to be said. `after V5: MVI_0418, 6-12`, `move V5 after V8` and `song voices 14 dB` do what they say. What
you did not name stays as it is, frame for frame, also what somebody changed in the list by hand.
Of a cut that was sent, much more can be said, by its clock too (`1:12: half as long`, `V5 as in cut-1`, `film at most 3:25`), and the answer proves what stayed: [Change a cut](../reference/change-a-cut.md).

A list can be read and changed by hand as well: [what each column is](../reference/list-of-shots.md). What it cannot say (another
colour, a title) you make as a movie of the same length and name in `PIECES.tsv`: the list, your file, and from which frame to which it stands in.
The framing of the shot under it does not count for it. A piece of another shape than the film is shown whole, with bars.

`cut0 kit song . --names` says the songs of the film, each with its id and its file. A song that is too long is not cut at a beat by hand. `cut0 kit song . --song old-street.m4a --length 90 --big-at 52` finds where
the same music comes again and says the ways to 90 s, big at second 52 and over on the song's own last chord: where the
joins are, what is left out, how likely a join is heard, and by how much the length and the big moment miss what you asked.
`--use 1` makes the file of the first one in `music/` and gives its row for the list. Where it can not be done with nothing to hear it
says so, with the nearest that can. With `--help` the command says the rest: another beginning, a fade, seconds to keep or to leave out.

## See it, then send it

- `cut0 kit preview .` makes the movie in `renders/`, and names a page of pictures of it: two stills of each shot, with their
  time in the film and the seconds of the clip. Look at it before you say that a cut is ready.
- `cut0 kit voices .` says every line that somebody says in the cut, with its time, how far the voice stands over the song
  and all else that is heard with it, and whether its beginning or its end is cut off. It reads the lists as they stand, in
  a second or so, with nothing made first. Under them it says, as the preview does, where a piece ends while they still laugh or before
  the answer, or begins inside a laugh, with the second to end or begin at. Where that is meant it is no fault. Set the loudness of a song under a voice by it, and need no program of your own.
- What is made is kept, shot by shot (in `renders/.made`, which can be thrown away at any time). After another loudness
  only the sound is made, after another shot only that shot, and a cut that you looked at is sent as it is. cut0 sees by
  itself what changed, also in a clip or in a ready-made piece, so leave `--force` out: it makes everything anew.
- One of these at a time is enough:

  | Command | What it makes |
  |---|---|
  | `preview` | the whole cut, 1280 by 720, for you to look at |
  | `send` | the same movie on the person's Film page, and a copy under 30 MB for a phone |
  | `try` | one part alone, 1280 by 720 |
  | `export` | the finished file, 1920 by 1080, or 3840 by 2160 with `--res 4k`, upright where the film is: once, when they say that it is good |
- A shot that asks for more than its clip has holds its last picture, and a file that is not there is black or silent. The
  answer names both.
- It says which pieces have a few frames of another shot of their clip at an end, and where to end or start them.
- The answer says how loud the whole film is. YouTube plays everything at about -14 LUFS, and a film much under that
  sounds weak on a phone. `"loudness": -14` in `cut0.project.json` (or `kit init --loud -14`) brings the whole film
  there by one gain, in the preview and in the finished file alike. Say so when you do it. A film with a few very loud
  moments stays a little under it, and the answer says so: turn those down in the list, and it comes nearer.
- `cut0 kit send . --name lake-v1 --told "What this cut is, in one or two sentences." --set-ups set-ups.json` It plays on
  the person's Film page from then on. `--told` stands beside it there.
- A film of over 1:15 goes out by its first minute until they say yes to that: `cut0 kit send . --first-minute --told "..."`. All of it goes out
  with `--whole` ([Small first](../reference/change-a-cut.md#small-first)).
- Sent too early, and they have not watched it: change the lists and send again with the same name and `--instead`. The new
  one takes the place of the first on their page, and replies and set-ups go with it to the same moments. `--declared`
  is then against the cut before both. Once they have watched the first or said something of it, cut0 says so, and the new one
  gets a name of its own. The lists of the first stay in `sent/.before/`.
- A cut you made with your own tools, sent as a finished file, has no list that cut0 could read, so nobody can say what of
  the footage it uses. Hand the pieces and the songs over: `cut0 kit used . --name lake-v2 --list used.tsv --songs songs.tsv`
  ([What a film made outside uses](../reference/list-of-shots.md#what-a-film-made-outside-uses)). The answer says at once what is heard and seen where one song gives way to another.
  What became in it of each comment goes with it: `--replies replies.json`, as with `cut0 kit send` ([below](#their-comments-and-the-next-cut)), or later and without a
  list: `cut0 kit used . --name lake-v2 --replies replies.json`.
- `--set-ups` is what the film sets up and where that comes back: two places, the thing in a few words, and what becomes of
  it: `[{"at": "0:42", "back": "11:05", "text": "The hole in the boat", "how": "closed"}]`. The person reads "The hole in
  the boat, closed at 11:05." in Story, on one line: `text` has 60 letters at most, and `how` is a word or two, 24 letters
  at most. Leave `back` and `how` out where it does not come back yet ("The storm behind the
  hills never comes back."), and send `[]` where the film sets nothing up. It
  stands for the next cuts too: one that loses a payoff is named when you send it.
- Everything that is wrong with a cut stands in one list at `cut0://problems/<film>/<cut>`, and the answer gives you that
  address: what goes against a rule of theirs, a shot they keep that is lost, footage that is seen twice, where a shot runs
  into another, and what they said and nobody answered. Read it before you tell them that the cut is ready.
- The answer says where the cut is made of something else than they agreed to: a song they never said yes to, other parts than
  those of the plan they confirmed, a story they did not choose. It goes out all the same. Say so when you show it, and pass on
  what they say with `relay`, with the song's name in it: then it is not said again. It also names their rules that cut0 can
  not measure. Hold the cut against those yourself.
- It names each single moment they said no to that the cut plays, and each they said yes to that no cut has had, by the clip and
  its seconds. Take the one out and put the other in, or tell them why it is as it is.
- The answer has three lines about the whole film: the longest stretch with nothing new in it, what is set up and
  not paid off, and where it is at its highest against the song. They are measured, or your own words given back, and they
  are not faults. Read them against what the film is for, and change what you did not mean.
  `cut0://film-shape/<film>` has the rest ([The shape of a film](../reference/film-shape.md)).
- It then asks, by name and once, for the parts that have no sentence. The person reads one under the name of each part
  before the film plays: what happens there, with the main thing before the first comma, since a long one ends there.
  Say it as you send, `--happens "The path=They walk up in the rain."`, once for each part, and nothing is asked. Of a first cut it is
  also why the part is there. Later, say it with `propose`: `{"subject": {"scene": "The path"}, "predicate": "scene.line", "value": "...", "confidence": 0.9}`.
- End your answer with the line that cut0 gives you for them. What you made is said in what they will see and
  hear, by the clock of the film ("the water lands at 0:15"), never in rows, frames or names of files.

- When an answer says that somebody in a clip asks that it stays out of the video (`asks_to_stay_out`), ask the person before
  you use that clip, whatever seconds of it you want. Pass what they say on with `relay` and the clip: `yes`, it may be
  used, or `no`, it stays out ([how](notes-from-chat.md#when-somebody-in-a-clip-asks-to-stay-out)).
- When you know of clips that are not to be in the film, or only once the person was asked, hand them over once as a list
  ([`cut0 kit keep-out`](../reference/cli.md#kit-keep-out)). No search and no page of stills has the first any more, and the others say so.

## Their comments, and the next cut

- Their comments are in your next turn's news, and in `board_inbox`, each with its time, its shot and the clip.
  A heart keeps that shot: it stays in every later cut, whole.
- Change what a comment means, and nothing else. A comment that can be read two ways is asked about.
- They said no to two cuts in a row, and yes to neither: do not send a third. Show them a few single moments with `show_footage`,
  for a yes or a no to each ([how to pass them on](notes-from-chat.md#yes-or-no-to-single-moments-before-there-is-a-cut)), and ask
  one question, the one that decides most. `relay` says so with the second no, and the page a
  chat starts with says it as what comes next. A no to one thing in a cut ("the credits are ugly", "too loud", a time) is none to the cut.
- What they say here in the chat you pass on with `relay` in the same turn ([how](notes-from-chat.md)). "Keep this shot" is
  the verdict `yes`. "Don't touch it" is `lock`: that stretch stays as it is, and `cut0 kit send` stops with the rows to put
  back when a cut changes it.
- `cut0 kit send . --name lake-v2 --declared "Weekend:240-360" --told "..." --replies replies.json`: `--declared` is what
  you meant to change, by the frames of the part in this cut. When anything else changed too, cut0 stops and names each thing
  with what it was and is now (`M1 (up to 8.0 dB softer)`), and then writes the whole `--declared` that would be taken. Read the
  names first: put back what you did not mean, and say only the rest. What only comes later because of it is no other change: a
  shot put in at the start is `Weekend:0-48`, however much follows and also when the song now begins with it. A shot that is
  shorter is said by the frames it has now. Of a song that steps back under the last shot, only that end has changed. Other
  names of the rows, or loudness points written another way that sound the same, are no change. Say no more than you changed:
  a part's name alone is all of it, and tells the person nothing.
- `--replies` is your reply to each comment, in one plain sentence: what is there now, or why you left it as it was. The
  person reads it under their own words, beside the new cut, and the comment is no longer open. The file is a list:
  `[{"note": "t397", "at": "0:31", "text": "The lake with the big rocks is there instead."}]`. `note` is the comment's id
  (`cut0://notes/<film>?status=open` has them), `at` where to look in the new cut. Leave `at` out where the shot is still
  in it. The answer names the comments that have no reply; send the same cut again with them.
- A cut that takes back something they asked for of an earlier one is not sent: a shot as long again as when they said "too
  long", a song as loud again, a shot that is back. cut0 says which, with their words and the numbers. Put it right, or say
  why it has to be so in a reply to that comment. `cut0 kit inspect .` says it before you make anything, and what of their
  comments on the newest cut the lists have not changed yet.
- A cut is not sent while a part that changed says no reason. Where one part changed, `--told` is its reason. Where more
  did, give each its own: `--why "Weekend=The boats come before the lunch, so the day has a morning."`, once for each.
  The first cut goes out without; its answer asks for the reasons, and the same command with them adds them to it.
- Tell them each thing that changed, with its time, and what did not.

## When they want one part another way

"Try the ending quieter" is a new version of that one part, beside the one they have. The film stays as it is.

- `cut0 kit try . --part Ending --name quieter --asked "try the ending quieter" --why "The song steps back, so the still
  water is what you hear last."` copies the list of that part and says what is in it, what the person keeps in it, and
  what has to stay for the parts beside it. `--asked` is what they said, word for word; `--why` is what this version
  tries that the one before does not. A name, "a new version" or the reason of the one before is none, and is refused.
- Change the copy it names (`film/v1/tries/work/ENDING-quieter.tsv`), then run the same command again. It makes that part
  alone, says what differs in plain words, and gives you the line that opens it for them beside the one it came from.
- `--from` starts from any other version: a cut (`--from lake-v1`), a try (`--from quieter`) or a version by its id in
  cut0 (`--from b12`). Without it, it is the part as the newest cut has it.
- Try two or three ways where a sentence can mean more than one thing, each with its own name and reason.

Where it is the song that is open, let them hear it: `cut0 kit audition . --part Ending --with old-street.m4a --with paper-boats.m4a
--on 15.8` makes that part once for each song, three at most, as versions they play side by side and choose from. Each song comes
in at that second on a full hit of its own (`--with old-street.m4a@26.7` names another second of it), is set as loud as the
quietest of them, and goes down under what is spoken. Which songs to offer, `cut0://song/<film>?for=Ending` says with reasons.
Which one it is, they say: cut0 does not know what a song feels like. Each version goes by the id
of its song (`Song 1f0c from 0:26.7`), as no file is named to a chat. The command says which file that is, and the owner's page too.

They choose on the Film page, or say it to you. `cut0 kit next . --told "The ending is the quieter one."` makes the next
cut from what they chose there: that part as they chose it, every other one to the letter as it was, and sends it. When they
said it to you: `--use "Ending=quieter"`. The same brings an earlier version back (`--use "Ending=lake-v1"`), or a whole
earlier cut (`--from lake-v1`). Nothing is lost by it: a list that you were changing and never sent is kept first, and the
answer says as what.

## The finished file

When they say that it is good: `cut0 kit export . --res 1080p`. It is made from the clips themselves, compared with the cut
they said yes to, picture by picture and sound by sound, and written to `exports/`. With `--to cuts/lake-1.mp4` it goes there instead, over nothing that is there, with a list of its
shots beside it, `cuts/lake-1.tsv`: n, film_from, film_to, clip, clip_from, clip_to, speed and why, with a tab between them
and the times in seconds. The answer ends with `verify: PASS`, or
with `verify: FAIL` and from when to when it is not as that cut, and in what: "0:01 to 0:02 (V2): the picture stands 31 dots
higher", "A2 (sea) is not heard". It says so too where the lists were changed after the cut was sent. Mend that, or send the
cut as it is now first: a file that fails is not the film they said yes to. Its first picture and its first sound are at 0, and both
end together. `--codec prores` makes it for an editing program (`.mov`), from the clips and through no other codec.
