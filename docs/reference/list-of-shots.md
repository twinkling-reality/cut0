# The list of shots

A film that is made with `cut0 kit` stands in lists: one for each part, under `film/v1/` in the film's folder, and `FILM.tsv`
with the parts in their order. `cut0 kit lay` writes them from a story in words ([The shots, in words](../how-to/cut-by-cut.md#the-shots-in-words)),
and every other command reads them. `cut0 kit init . --title "Lake weekend" --project <film> --fps 24 --parts "Weekend"` makes empty ones, with
`--width 1080 --height 1920` for a film that is watched upright. A list can be changed by hand at any time: `cut0 kit lay` goes on from what stands in it ([Change a cut](change-a-cut.md)).

A row is one shot, or one sound, with a tab between the columns; what is left empty is as usual.

| Column | What it is |
|---|---|
| `kind` | `pic` a shot, `snd` a sound, `gap` black |
| `row` | a name of your own for the row: `V1`, `A1`. A list may be numbered afresh at any time: cut0 knows a shot by what it shows |
| `media`, `file` | the clip's id in cut0, and its file, seen from the film's folder |
| `src_in`, `src_out` | from where to where in the clip, **in seconds** |
| `rec_in`, `rec_out` | from where to where in the part, **in frames**; the first shot begins at 0 and each begins where the last one ends |
| `lane` | 0 for the picture; any other number for sounds that play together |
| `level_db` | how loud, 0 as recorded; `mute` for a shot whose own sound is not wanted |
| `keys` | another loudness on the way: `frame:dB;frame:dB`, by the frames of the part. Each is added to `level_db`; between two it goes evenly from the one to the other, before the first and after the last it stays. `level_db` -4 with `100:0;112:-8` is -4 dB until frame 100 and -12 dB from frame 112 |
| `fade_in`, `fade_out` | of the sound, in frames, inside the row: from silence at its start, to silence at its end |
| `channels` | `L` or `R` to use one side of a recording alone |
| `framing` | `fill` (as usual) or `fit`, which leaves bars; an upright clip fills with its middle |
| `crop_l`, `crop_r`, `crop_t`, `crop_b` | how much of the clip is left out at each side, in percent of the clip, 45 at most. What is left fills the frame, so this alone moves into a picture: 20, 20, 15 and 25 show three fifths of it, a little above its middle |
| `scale` | how large the picture is, in percent, after that: 100 fills the frame, 130 is closer |
| `pos_x`, `pos_y` | how far the picture is moved, to the right and up, in the dots of the film's full size (`width` and `height` in `cut0.project.json`); it moves only as far as there is picture |
| `speed` | 100 as filmed, 50 half as fast, 125 faster. `src_out` less `src_in` is then the length of the shot times the speed: a shot of 2 seconds at 125 takes 2.5 seconds of its clip |
| `role` | what a sound is: `music`, `effects`, or `dialogue` for somebody speaking, which it is taken for where nothing is said |
| `trans_out` | how a shot ends: `cut` (as usual), `dissolve:12` into the next one, `fade:48` to black; in frames |
| `note` | why this shot is here. The person reads it beside the shot, so write it for them |

A song over two parts, or a voice that goes over their border, is a row in each: in the second its `src_in` is where the first one stopped. cut0 joins
them with no gap.

A line that begins with `#` is no row. `cut0 kit lay` writes there, at the end of the list, the film's pictures a second and its size,
and what was said of each shot, with a mark of the row as it was laid. Where the row is another by now, the row counts and not the words. Your own such lines stay. Where the
song is said to lie elsewhere, or the whole story is said again, a list in which something was changed by hand is kept as `before` first.

## What a film made outside uses

A film that is built by other scripts has no such lists. One plain list says what it uses, with a tab or a comma between the columns:

```
file	from	to
boat.mov	8	10
rope.mov	0:02	0:05.5
```

`file` is the file's name, or its whole path where two clips have one name. A GoPro clip may go by either name the camera gives it: `GX010532.MP4`
is taken for the small `GL010532.mp4` where cut0 has only that one. For a name cut0 does not know, the answer gives the files whose names come nearest.
 `from` and `to` are places in the clip, in seconds or as a clock.
A first line over it, `# why: ...`, says why this cut is there, as over any other list.
`film_from` and `film_to` may stand beside them, in seconds of the film, and then its shots stand where they play. Where one piece runs
into the next, that is taken for a cross-fade, and each ends and begins in the middle of it. One inside the time of another lies over it.

Its songs stand in the same list, a line for each stretch of one, or in a small list of their own, `--songs songs.tsv`:

```
film_from	film_to	song	song_from
0	18.5	songs/paper-boats.m4a	15
18.5	50	songs/old-street.m4a	62.4
```

`song` is the file of the song itself, and `song_from` is its second that is heard first. Where the film plays a file the song was cut into, either name will do: each stretch
is held against the sound of the finished film, and where it plays another second than the list says, or a name cut0 has no song of, the answer says which song and which second it is, and
cut0 goes by that ([which second plays](../explanation/media.md#where-one-song-gives-way-to-another)). A song that plays where the list names none is taken in and said. A file shorter than 30 s in which none of the songs is heard, such as a last chord that rings on, counts as a sound and is named where it is heard. It is listened to once for each film and list, and again when another song has come to the film. Where the film jumps inside a song a new line begins. `fade_in` and `fade_out` may say over how many seconds it comes up or goes down.
The songs can be handed over later, with `--songs` and no `--list`. A list of pieces that is handed over again without songs keeps them.

With its songs the answer says for each place where one gives way to another ([Where one song gives way to another](../explanation/media.md#where-one-song-gives-way-to-another)) how long no song plays, how much louder or quieter the film gets, how long it is until the full hit, how
the old song was left, what else is heard there, whether a real sound before it lies on its beat, and which pictures stand before and after it. `cut0 check lake-v2` and
`cut0://problems/<film>/lake-v2` say it again, with the ids of songs and clips in place of their names.

Where the finished film is there and the list says when each piece plays, each piece is also held against its clip, and the answer names those that are not as wide for their height as they were filmed
([Pictures that look made](../explanation/media.md#pictures-that-look-made)). That is done once for each film and list, and takes at most 45 seconds of a call: what is left the same command goes on with. A clip that only iCloud has is not fetched for it.

`cut0 kit used . --name lake-v2 --list used.tsv` keeps it as `film/v1/sent/lake-v2/USED.tsv`, and cut0 reads that as the version
of the whole film. The movie is found by its name in the folder for previews, else say it with `--file`. The answer names the version, the files
cut0 has no clip of, the lines it left out and why, and a cut that was sent later. The rest of the list is taken. The same command again
puts a better list in its place. A cut that has lists of its parts takes none.

`--replies replies.json` says what became in this cut of each comment on the one before, as `cut0 kit send` does
([the file](../how-to/cut-by-cut.md)): the person reads it under their own words on the Film page, the comment is open no longer, and the
answer names those that have no reply. It goes with the list or comes later and alone, and a reply to the same comment takes the place of the
first. A comment that is not of this film, or a time past the end of the cut, and nothing is kept. Whether it is as they wanted is for them to say.

From then on every answer goes by it, by the second: what is in the film, what is not used yet, repeats, what came before. The other
seconds of a used clip are not in the film, and are offered after the clips that nobody used. A list stands for its own cut alone. Where a newer cut has none, cut0 says
that what it knows is of the older one. What the person picks of a part later stands beside the list.

A film that was handed over so is the newest cut there is, also where cut0 itself sent an earlier one: the Film page opens with it and a page that is open goes on
to it. One that is less than half as long as the cut before it is a piece to try something in, and takes no such place.
