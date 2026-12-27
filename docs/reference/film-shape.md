# The shape of a film

What cut0 can tell of a whole cut: where it builds, where it rests, where it turns and where it is at its
highest; where nothing new comes; what comes back after a long time away; and, in the words of the agent that made
it, what it sets up and where that is paid off. A person has it in Story beside the film. An agent reads
`cut0://film-shape/<project>` or `cut0://film-shape/<project>/<cut>`, and is told three lines of it when it sends a cut.
The rules are in `src/film-shape.mjs` and `src/film-stretches.mjs`, their numbers in `SHAPE` and `STRETCH` there.

There is no score, and nothing here is a fault. Every number is of this film against itself: "high" is high
against the rest of the same cut.

## Measured: how strong it is

Three things are measured all along the cut, over a stretch of about nine shots (8 to 40 seconds, an eighth of the film
at the most): how fast it is cut, how much moves in the pictures, and how loud its movie is. The three together are the
curve of Hanjalic and Xu ([Affective video content representation and modeling, 2005](https://doi.org/10.1109/TMM.2004.840618)).

One of them counts only where the film's high places differ from its low ones by enough to be seen or heard: 1.6
times as many cuts, 1.6 times as much movement, 4 dB. For the cuts and the movement, the same shots in another order
must also hardly ever (2 times in 100) give as large a difference. Then, where at least two of the three agree:

- `highest`: the one place that is clearly above every other. Where two are as high, or the three do not agree, it is null.
- `builds`: a slow rise that is much larger than what the film goes up and down from shot to shot.
- `rests`: a stretch well below what is on both sides of it.
- `turns`: a change at one cut that a slow change does not explain; `with` says what else changes there (`song`, `part`,
  `time of day`).

`sound_end` is there where the sound of the film does not go out but stops: how loud it still is at the end (`db`), and how
much quieter that is than the loudest of the last 3 seconds (`fell_db`, under 10). It is null where the sound goes out, and
where it was too quiet at the end to be missed. It may be meant: a `fade_out` on the last sound lets it go out.

`songs` says of each song where it is at its `biggest` in the cut, from its step up on, also where the cut plays only pieces of
it joined together. `said` gives that second and whether a shot begins there, also where the film has no one highest place. Where
nobody has listened to the song yet, or the owner holds it (for an agent), `known` is false and `said` calls it not known.

Each carries `by`, which of the three it rests on (of `highest`, `most` says which are at their own highest there too),
and its numbers: `shot_s` (how long a shot lasts there), `moves_times` (the movement against the usual of this film),
`db` and `over_mid_db`. When nothing can be said, `why` says why. A shape is asked only of a film of 40 seconds and 12
shots or more.

Only what cut0 knows the shots of is measured. Over credits, a card or black that no list names with a clip cut0 has, the
line has a hole (of 5 seconds or more), and no build or rest goes over one. `unseen` has every such stretch.

How loud the movie is has to be heard once, which is the one slow step. cut0 does it when a cut is sent or found, and
keeps it: beside the lists of the cut (`SOUND.json`, which `cut0 kit send` writes) or in its own
[data folder](files.md). It listens to the phone copy where there is one of the same length.

How often that is right was tried on 900 made-up films of nine kinds whose shape is known from how they were made (one
build, a false peak, a flat film and so on), none of which was used to choose the numbers:

| | Right | Wrong | Not said |
| --- | --- | --- | --- |
| The highest place | 357 | 4 | 28 |
| A build | 411 | 34 | 189 |
| A rest | 277 | 15 | 23 |
| A turn | 111 | 7 | 89 |

Of the films with no shape, nothing was said that is not so. A film whose high and low places differ less is said less
about: at half the difference, the highest place was right 128 times, wrong 2 and not said 89.

## Measured: where nothing new comes

`nothing_new`: the longest stretches, of 20 seconds or more, in which there is no place, person or kind of picture that
was not there in the last minute, no song that starts, stops or changes, nobody who begins or stops talking, and no change
in how fast it is cut or how loud it is. `same` says what stays the same. Every second of such a stretch is of a clip
that cut0 has looked at: a title, credits, a card, a still picture, a ready-made piece, black, and a clip it does not have
or has not looked at may show anything, so each of them ends it. `known` says how many shots were looked at. Of a film
that has none of these stretches nothing is said, and the line an agent is told names the place cut0 saw nothing of.

`twice`: the same moment of a clip shown again (`moments`), and shots within 45 seconds of each other that are of one
clip or as good as alike (`close`: the six with the fewest shots between them, of `close_in_all`). When a cut is sent only
how many of them lie in the longest stretch with nothing new is told.

`back`: a person, a place, a song or a thing that was there, was away for a minute or more and at least a seventh of the
film, and comes back. cut0 says that it comes back. Whether that pays anything off is for who made it to say.

Not measured, so not said: whether a part is longer than what it is for needs, whether a stretch is dull, and what a
viewer feels.

## Said: what it sets up

An agent gives it with the cut: `cut0 kit send <folder> --name <cut> --told "..." --set-ups <file>`. The file is a list:

```json
[{"at": "0:42", "back": "11:05", "text": "The hole in the boat", "how": "closed"}]
```

`at` and `back` are times of this cut. `text` is the thing in a few words (60 letters at the most), and `how` what becomes of
it where it comes back, in a word or two (24): the page puts them on one line, "The hole in the boat, closed at 11:05."
Leave `how` out where nothing becomes of it, and `back` too where it does not come back yet. A place
that is past the end, in black, before the place that sets it up, or in the same shot is refused before anything is made. `[]` says that
the film sets nothing up. It is kept in the cut's `SENT.json` as `set_ups`.

It stands for every later cut until another list is given. Each place is found again by its clip and the second of
it, so it moves with the film. `state` is `paid`, `open` (nobody said where it comes back), `lost` (where it came back
is not in this cut), `unset` (what set it up is not) or `turned` (it now comes back before it is set up). `was` has
the cut it was given with and the times there. Set-ups and payoffs in the log (`propose`: `setups`, `payoffs`) whose
ranges play in the cut are told with them, with their id as `record`.

## What an agent is not told

The names of places from where a clip was filmed, the names of files, and anything of a clip the owner holds: such a shot
counts as one that was not looked at. A person's name is told where the owner lets it be.
