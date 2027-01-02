# Change a cut

A cut that exists is changed with lines that say what is new. Everything no line names stays, and the answer proves that on
the finished movie:

```
cut0 kit lay . --project <film> --name cut-2 --told "What is new in it, in a sentence." \
  --say "Thursday V6: half as long" --say "back 1:46 of cut-1" --say "film at most 3:25"
```

The lists may have been written by cut0, by hand or by a program: no story has to stand in them. Without `--name` and `--told`
only the lists are laid, and `cut0 kit preview` makes the movie. A name that was sent is never made over. `--project` can be left
out where `cut0.project.json` names the film.

## Which shot

| Said | Is |
|---|---|
| `V5` | the row `V5`, where one part alone has it |
| `Monday V5` | the row `V5` of the part Monday |
| `0:26` | what was seen at 0:26 of the cut they were **sent last**, wherever it stands now |
| `0:26 of cut-1` | what was seen at 0:26 of `cut-1` |
| `"build it before the rain"` | the shot in which somebody says that, where words are shared with you |
| `Monday A2` | the shot under which that voice is heard |
| `IMG_2133` | the shot that plays this clip, where the film has it once |
| `the first shot`, `the last shot` | of the film |

`V3 to V6`, `V3, V8`, `0:40-1:10` and the name of a part say several shots, for `drop`, `keep`, `on the beat`, a length and `no music`: `V3, V8: half as long`.

## What is new

| Line | What it does |
|---|---|
| `V5: IMG_2133, 4-7` | another picture there, as long as the one that was there. [All a shot can say](../how-to/make-a-film.md#3-the-shots-in-words) can stand here |
| `V5: half as long` | also `twice as long`, `30% shorter`, `1.5 s longer`, `2 beats shorter`, `a bit longer`. Its first picture stays, unless words lie at its end; what is said in it stays whole, over the next shot where it has to; who was cut off in the middle of a line is heard on as far as a longer shot shows it; and the cuts after it stay on the beat where they were, so it may be a little more or less than was said, and the answer says by how much |
| `V5: +1 s`, `V5: 2 s` | a sign before it is by how much, without one it is how long |
| `V5: the last 2 s` | of what it shows now the end, and not the beginning |
| `V5: longer again` | halfway back to how long it was in the last cut in which it was longer |
| `V5: as in cut-1` | the shot as it was there: its seconds, its frame, its length and the sound that belongs to it |
| `Monday as in cut-1` | the whole part: its shots, their order and what belongs to each. The other parts stay as they are now |
| `back 0:26 of cut-1` | a shot that was taken out, between those it stood between, picture and sound |
| `V5: no music` | the song is silent under it, and comes back after it |
| `V5: closer`, `V5: 1 s later in its clip`, `V5: 3 dB louder`, `song 3 dB softer` | than it is now; the louder and softer of a shot is that of its own sound |
| `by its time: IMG_2133, 3-9` | a new shot where it belongs by the day and the time it was filmed; `in Monday: IMG_2133, 3-9` does so in that part |
| `after V5: ...`, `before V5: ...`, `drop V5`, `move V5 after V8`, `swap V5 with V8` | a new shot, one less, one elsewhere, two that change places. One that goes to a part which has its name already gets a free one there, and the answer says it: `Moved: Out V3, now Back V3a, after Back V3.` |
| `move V5 to Monday`, `move V5 two later` | into that part, by when it was filmed, and where nothing says that, at its end; so many shots on, or `earlier` |
| `Monday on the beat` | every cut inside that part goes to a beat of the song; the part stays as long as it was |
| `film at most 4:20` | takes beat by beat from the shots that stand longest, of those in which nobody talks, and never more than half of one. Where that is not enough nothing is laid, and it says what could go |
| `Monday at most 1:10`, `Monday 5 s shorter`, `film 10 s shorter` | the same for one part, or by so much than in the cut they were sent last. Nothing is made longer that way: cut0 does not know of what more is to be seen |
| `last words "there they come"` | the shot in which that is said goes after the last in which anybody else talks |
| `keep 0:40-1:10` | those shots stay as they are, also under `film at most`; a line that would change one is refused |

Ordinary words do as well: `cut V5 in half`, `replace 0:26 with IMG_2133, 4-7`, `add 3 s of IMG_2133 after V5`, `take V5 out`, `shave 1 s off
V5`, `undo V5`, `V5 drags, give it 1 s less`, `IMG_2133 between V5 and V6`, `start with V8`, `make V5 and V6 half as long`, `trim 5 s off Monday`, `Monday ends with V8`, `V3 1 s shorter, V8 no music`, `drop V5 (too dark)`, `black for 1 s after V5`, `make the film no longer than 4:20`, `nobody talks after "there they come"`. What can mean two things (`V5: slower`, `V5: 50%`) or leaves
a choice open (`V5: another picture`) is asked about, with the lines that say the one and the other: cut0 picks no clip and guesses no meaning.

`film at most` and `last words` stay in the first list as a remark (`# film at most 260 s`), and every cut after it is held against them.

One line that is not understood, and nothing is laid. What a line was taken to mean stands first in the answer (`0:26 of cut-1 is Monday V5 (0:24.1 to
0:27.3, IMG_2133.mp4)`), then what was laid anew.

What was said is also why the part is another: it stands over its list as `# why: V5: too long on nothing.`, in your words where the line has some
after its bar, so `kit send` does not ask for a `--why` of these parts. A song whose loudness somebody set by hand stays as loud under each picture
as it was there, wherever that picture goes; where two stand side by side that did not, it goes from one to the other in a quarter of a second.

What is held back by the person comes back by none of these lines, and a shot that shows some of it already shows no more of it. No cut that was sent is ever changed.

## Before it is made

Every answer that lays a cut, offers a version, writes an export or makes a preview says what stands against it (`src/before-laid.mjs`).
Nothing is held up by it.

> 3 of 40 shots have no cause given (V4 at 0:22, V9 at 0:41, V30 at 2:10): nothing says why they follow the one before.
> 12 of 40 shots come from clips never seen in motion (V2 at 0:08 and 11 more).
> They said no to the song Blue Water: "too sweet" (4 July, t85).

- **No cause given** is what is counted, never "no cause". A cause is given where the line of a shot says why it is there after its bar, in
  words that say more than "next" or "transition"; where one moment that was found in a clip holds both shots; where a [link](../explanation/media.md#links-between-moments)
  that is more likely than not says that the second comes of the first or answers it; or where the clip goes on where it stopped. `V5: | she heard the bark` gives one to a shot that is laid, and moves nothing. The first shot follows none and needs none.
- **Never seen in motion** counts the videos of which nobody looked at the seconds that play with four pictures a second or more
  ([Seen in motion](../explanation/media.md)). A photo is not counted, and neither is a clip that an agent says it watched
  ([Watched by an agent](../explanation/happenings.md#watched-by-an-agent)).
- **Turned down or doubted**: songs, by the name or the file, moments, by the same seconds of the same clip, and whole versions and cuts, where half or
  more of their shots are here again by the same seconds. Each has their own words and the day. What only sounds alike is not counted.
- **Comes back**: a clip that stands three times or more within 6 seconds, with other shots between (`src/clip-comes-again.mjs`): "This clip comes back at 1:02, 1:04 and 1:07".
  Pieces of it that follow one another are one, once more after another shot is a cutaway, and a return whose why says that it is meant ("split in two", "back to her", "cut between
  the two on purpose") does not count. Nor does one where the clip ran on while the others were seen, as each camera does in a talk that two of them film: its source is as
  much later as the film is, to half a second, or its own sound is heard under the others and is where the picture is as that comes back. What counts is a source that jumps, stands still or goes back.
  `cut0://problems` has it as `clip_comes_back` for a version, a sent cut and a list of used pieces that says when each plays. In 500 made-up cuts of each kind
  it was silent over travel films, a scene of 12 clips, talks with cutaways, a refrain and quick talks between two cameras. Where words were taken out at a quarter of the cuts of such a talk
  it spoke in about one of eight, and in none with the sound laid under. It spoke in about half of the fast song cuts whose 30 clips were strewn by chance.
  Of planted faults it found all whose source stood still, went on where it had stopped or went back, and 94 percent of those anywhere in a clip of 30 seconds. It misses those whose source
  happens to be as much later as the film is: about three of four where each return was 1 to 3 seconds later in the clip.

`--json` and the tools have it as `before`: `no_cause_given` (`none`, `of`, `at`, and `links` where what
joins two clips was not looked at in full), `never_in_motion` (`shots`, `of`, `clips`, `at`), `comes_back` where there is one (`clip`, `at`, `over_s`) and
`turned_down`; `propose` by the id of each version. A whole film that is laid also has the places of it they judged before, an opening, a change from
one part to the next or an ending, with what made them work or not, where an agent wrote that down
([Before something is made](../explanation/story-records.md#before-something-is-made)). The person sees the same on the cut and on the version ([Warnings](board.md#warnings)).

## Small first

A film of over 1:15 is shown by its first minute until that minute has a yes from the person (`src/first-minute.mjs`). `cut0 kit send` of the whole then
stops before anything is made, and gives the call:

> Small first. They have not said yes to the first minute of cut-1 yet. The whole is 4:10 long: show them 0:00 to 0:58 of it, and the rest once
> they say yes. Nothing was sent.
> The first minute alone: cut0 kit send . --first-minute --told "The boat waits, and the race begins."
> All of it, where they asked for that or you mean it: the same again with --whole.

- `--first-minute` makes and sends the film up to the end of the shot nearest to a minute. The lists stay as they are. The cut is called `first-minute`, or
  as `--name` says, and what comes after it is not told as lost or taken back.
- `--whole` sends all of it. A cut that is out already is sent again without it, as with a reply.
- `cut0 kit preview`, `cut0 kit next --told`, `propose`, `export_fcpxml` and `board_post` of a movie of the film say the same line and stop nothing. In the
  tools it is `first_minute`, with a call of `preview` for the first 60 s at most.
- **Their yes** is one to the first minute of a cut, to a cut as a whole, or a version they chose. It holds for every cut whose first minute shows and
  sounds the same, and no more once anything in it is another. The newest word counts. A version that is no list is compared by its shots alone.

On their Film page the newest cut has First Minute with Yes and No ([First Minute](board.md#first-minute)).

## The proof

`cut0 kit lay --name`, `preview` and `send` hold the new movie against the cut that was sent last:

> Held against cut-3 on the two finished movies: the other 58 shots are as they were, picture for picture, 12 of them 3.1 s later;
> under 46 of them the same sound, under the other 12 the song has gone on with the film, and all else is the same. New: Monday V5a 0:26 (3 s of IMG_2133.mp4). Gone: Friday V3 (2.4 s of IMG_2150.mp4, at 1:46).

- **Pictures.** A shot nobody changed is taken over as it was made, so it lies in both movies byte for byte; that is what is looked at.
  A shot that was made anew is drawn from both movies and laid over the other: it says how many those were.
- **Sound.** Each shot's stretch is laid over the one it was, wherever it stands now, a quarter of a second at a time. That the whole film is
  louder or softer is told once and is no difference of a shot.
- **`the song has gone on with the film, and all else is the same`**: a shot that comes later has another second of the song under it. The song of both
  cuts is mixed by itself from their lists, taken out of the one and put into the other, and what is heard now has to be that, so this is measured
  too. Where a sound of the film is not there any more it says that it was read from the lists.
- What the lists say is heard otherwise is named, also under a shot whose picture is another too: `the song is 3 dB softer`, `the song is at another place, 1 s further on in it`.
- **`NOT as in cut-3, though the lists say it is`** comes first where movie and lists do not agree: the movie was made from other lists,
  by another program, or something went wrong. Do not send it before you know which.
- Where the movie of the earlier cut is gone only the lists are held against each other, and it says that nothing was measured.

Then what is new or another is measured, and nothing else: whether each line in it is whole and how far it stands over all else that is heard,
whether a join inside a song holds its beat, how many of the new cuts are on a beat, what is soft or changes its light, a moment that is in the film
twice, whom one sees more or less of, and how long the film is, also against what was asked. These are measures and no faults.

## What is made again

Only shots that show something else are made, and are joined with the others, which are taken over as they lie. The sound is mixed anew as a
whole. The copy for a phone is made in stretches of about twelve seconds, and only those are made again that show something else or, for the clock in
its corner, come at another time: after a shot that is longer or shorter now that is all of it from there on. `--no-clock` leaves the clock out. The
proof decodes no picture that lies in both movies byte for byte.

`--json` has it as `as_before`: `same`, `drawn`, `later`, `sound_same`, `song_gone_on`, `new`, `changed`, `gone`, `sound`, `wrong`, and `of_new`. It is kept beside
the lists of a cut as `AS-BEFORE.json`, and `cut0://problems/<film>/<cut>` tells it to an agent: `as_before`, and `new: true` at each finding that
is in what is new. A shot of a clip that agent may not see is counted there and not named.

`cut0 kit voices . --since cut-3` says the lines of what is new since that cut alone, before a movie is made. A clip in it
that cut0 has not listened to yet is named: somebody may talk there.

An agent without a shell says the same lines to `lay_shots`, with the lists as text. That tool knows no cut that was sent, so `cut-1`
and `back` mean nothing to it, and `0:26` is a time of the lists it was given.
