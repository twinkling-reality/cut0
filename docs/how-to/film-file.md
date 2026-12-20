# Make the film file

cut0 joins the parts of a film into one file to watch: in order, at one loudness, looked at again
at every join, with a small copy for a phone if you want one. When one part changes, only that
part's work is done again.

This is the file for watching. The file for the editor is the
[FCPXML export](../explanation/final-cut-pro.md).

## On the board

In the Film view press the film's name at the top left. What opens has a row "Movie file". Press "Make the
movie file". The row says how far it is and "Stop" beside it stops it. Then it gives the file by its
name: a press downloads it.

When something stands in the way, nothing is made, and the row names each part with why and what you can
do about it, such as "Make it from the clips" or "Without them". When the film changes after its file
was made, the row says so and offers "Make it again".

Everything below is the same thing for a script or an agent, and what the board does not ask about.

## What it is made of

Each part gives the version that is in the film, and the movie exported of that version. cut0
knows the movie when the version comes from a [followed work folder](work-folders.md) and its
movie is saved with it. For any other part, name the file once. A movie that was exported goes in as it
is: cut0 trims nothing, adds nothing and changes no colour.

## With no editor

In a film no part of which was ever exported, cut0 makes each part itself, from the clips its version
plays. It is the plain cut: the shots in their order, each as long as it was cut, with the sound it was
filmed with. It has no titles, effects, transitions, colour work or music, and no clip is made
louder or softer than another. A song laid under a version is not in it, and the answer says so (`not_in_it`).

The film takes the size and the frame rate most of its shots have, up to 60 frames a second; a shot of
another shape stands whole, with bars. HDR is brought to Rec. 709 by the Mac's own scaler. It is H.264.

Where somebody does export, cut0 asks first: beside parts that have a movie, and for a part that plays a
Final Cut project. `"own": ["sc4"]` says yes for a part, as "Make it from the clips" does on the board. Of a
project it takes the shots of the main line and leaves out its titles, effects, music and other layers. A
movie exported later is always used in its place.

cut0 cannot make a part that comes from a followed file, has a gap or a shot at another speed, or plays a clip
that is not on this Mac. It says which of these it is.

Ask what a film file would be made of. Nothing is made:

```
POST /api/owner/deliver/look
{"project": "film", "files": {"sc3": "/Volumes/Work/exports/part 3.mov"}}
```

The answer lists every part with where it starts, whether its pictures are copied or encoded
again and why, and what stands in the way, one `line` for each. `files` is needed only for the
parts it has no movie of.

## What stands in the way

Nothing is made while one of these is open:

| `kind` | What it means | What you can say |
| --- | --- | --- |
| `no version` | No version of the part is in the film yet. | `without` |
| `no file` | There is no movie of its version, or it is not there any more. | `own` where cut0 can make it, `without` |
| `older` | Its file was made before the version that is in the film. | `anyway`, `without` |
| `newer` | Its version was changed after you picked it, and the file is of the later one. | `anyway`, `without` |
| `length` | Its file is more than half a second longer or shorter than its version. | `anyway`, `without` |
| `size`, `rate`, `scan` | It is of another size, frame rate or scan than most of the film. | `anyway`, `without` |
| `tracks` | It has more than one sound track: only the first would be used. | `anyway`, `without` |
| `unknown` | It plays clips cut0 does not have, and you hold footage back: cut0 cannot say whether some is in it. | `anyway`, `without` |
| `colour` | Its colour is another than the film's. cut0 does not convert colour. | `without` |
| `held` | It plays footage you hold back, with the place. | `without` |

Export the part again, or settle it by the part's scene id:

```
POST /api/owner/deliver/make
{"project": "film", "anyway": ["sc4"], "without": ["sc7"]}
```

- `anyway` goes on with the file as it is. A part of another size is fitted into the film's frame
  with bars, one of another rate gets the film's by leaving out or repeating frames.
- `own` lets cut0 make the part from its clips ([With no editor](#with-no-editor)).
- `without` leaves the part out.
- What you settle is kept for that version and that file, and asked again when one of them changes.
  `back` takes it back: `{"project": "film", "back": ["sc7"]}`.

## Make it, stop it, see how it stands

`POST /api/owner/deliver/make` with `{"project": "film"}` makes the file when nothing stands in the
way. One film file is made at a time, at low priority. It goes on after a restart, and while the
disk is full it waits and says so. `POST /api/owner/deliver/stop` stops it: what was made before
stays as it was.

`GET /api/board/deliver/file?project=film` gives the film file, and with `&phone=1` the phone copy.
`GET /api/board/deliver?project=film` says how it stands in one `line`, with `status` (`none`,
`queued`, `being made`, `made` or `failed`) and, once there is a film:

- `film.file`, and `film.parts` with `starts_at`, `starts_s` and `length_s` of each, and `from_clips`
  where cut0 made it;
- `film.check.found`: what was found in it, the worst first, each with its `time` and a `line`, or
  "Nothing found.", with `looked` and `not_looked` saying what that is worth;
- `film.again`: which parts were encoded, measured and made small again for it;
- `film.since`: what changed after it was made, such as a part with another cut, a part exported
  again, or footage you hold back now and the file still shows.

Asking again when nothing changed gives the same film, and makes nothing.

## Copied or encoded again

Pictures are copied as they are, which loses nothing and takes about as long as copying the files:

- **ProRes** parts of one size, rate and colour are always copied. One that differs and that you go
  on with is encoded to ProRes of the same kind, and the others stay as they are.
- **H.264 and HEVC** parts are copied when all of them were exported with the same settings. A file
  of these formats has its settings once, at its start, so when one part has others, every part is
  encoded again, and the answer says so before anything is made.

The sound is always made new: it is the one thing of the film that changes.

The file is an MP4 for H.264 and HEVC, with AAC sound, and a MOV for ProRes, with 24-bit sound.

## Loudness

cut0 measures every part, then raises or lowers the whole film by one amount, so the parts keep
their balance. Peaks that would pass the limit are held by a limiter.

| Setting | Starts at | Where that comes from |
| --- | --- | --- |
| `loudness` | -16 LUFS | What Apple asks of podcasts. It suits phones, laptops and the web. European broadcast asks for -23 (EBU R 128). |
| `peak` | -1 dBTP | The highest true peak EBU R 128 allows. |
| `most` | 3 dB | cut0's own: the most the limiter may take from a peak before it is heard as squashed. |

When the limiter would have to take more than `most` anywhere, the film is left quieter, and the
answer says how loud it is, which moment holds it back and in which part: lower that moment, or
allow more.

The settings belong to one film and are an owner action, like every switch:

```json
{"op": "deliver", "project": "film", "loudness": -14, "peak": -1, "most": 3}
```

`"level": false` leaves the sound as the parts have it.

## A copy for a phone

`{"op": "deliver", "project": "film", "phone_mb": 200}` adds a copy of at most 200 MB to every film
file; `null` stops it. `phone_mb` in `make` asks for one this time. It is H.264 in Rec. 709, which
every phone plays, as large a picture as the size allows. HDR is brought to Rec. 709 by the Mac's
own scaler. A size too small to watch is refused with the one that would do.

## Where it is written

Into cut0's data folder, `films/<project>/`, named after the film. To have it elsewhere, name a
folder: `{"op": "deliver", "project": "film", "folder": "/Volumes/Work/films"}`, or `null` for
cut0's own. Refused: your home folder, a whole disk, ~/Movies, a Final Cut library, a folder of
footage, a followed work folder, and cut0's own folders.

cut0 writes over a film file only when it made that file and nobody changed it since. Any other
file of the same name stays, and the film is named "Film 2".

## What an agent can do

An agent with the `export` scope has one tool for it, [`deliver`](../reference/mcp.md): ask for the
film file, and ask how it stands. It settles nothing. A part that is missing, held or out of date
waits for you, and so do the loudness, the limit, the folder and the phone copy. Its answers hold no
path and no file name.

## What needs your eyes and ears

The checks find holes, doubled and black frames, lost sound, and music that stops where your
song maps say it goes on. They do not know whether a join is good. Watch
the joins, and listen to the loudest moments: `film.sound.limiter` says the most the limiter took
from a peak, in dB, and not where.
