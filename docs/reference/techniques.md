# Techniques

cut0 finds some editing techniques in every version by itself: the shot or the cut that uses one, the
numbers it rests on, and one plain sentence made from those numbers. No model is asked and nothing is
sent anywhere. The rules are in `src/techniques.mjs`, their numbers in `RULES` there.

A technique is said only where the version's own records settle it. Where they leave a doubt (a clip
laid over the cut, a fade there, a clip nothing has measured, media the owner holds back), cut0 says
nothing. So a technique that is missing is not a sign that it is not used.

## What is found

| Technique | Found when | The number comes from |
| --- | --- | --- |
| J-cut | The sound of a shot comes in more than 90 ms before its picture, under the shot before it, in step with its picture and loud enough to be heard | ITU-R BT.1359-1 (1998): sound up to 90 ms early or 185 ms late is accepted as together with its picture |
| L-cut | The sound of a shot goes on for more than 185 ms after its picture ends | The same |
| Jump cut | 0.2 to 30 s of one shot are left out and the camera stands where it stood: it moved by less than a quarter of the frame in between | The [30-degree rule](https://en.wikipedia.org/wiki/Jump_cut): a smaller change of angle reads as a jump. The quarter and the times are cut0's own |
| Cutaway | The picture leaves a shot for another clip and comes back to the place it would have reached | The definition; no number |
| Match cut | The camera pans or tilts on both sides of the cut, within 20 degrees and at speeds that differ by less than half | cut0's own |
| Cut on the beat | The cut is within 2 frames of a beat of the version's own song, so are 5 of the 7 cuts around it, and so many cuts land on a beat that chance gives it less than once in a hundred | cut0's own |
| Hit point | The cut is within 2 frames of a drop or a lift of the song | cut0's own |
| Hold | The shot stays at least 2 s and twice as long as the longest of the two shots before it and the two after | [Long take](https://en.wikipedia.org/wiki/Long_take): longer than the pace of what is around it. The factor is cut0's own |
| Montage | 5 or more shots under 3 s in a row under one song, of 5 or more clips filmed over an hour or more | [Cutting and others, 2011](https://pmc.ncbi.nlm.nih.gov/articles/PMC3485803): shots in newer films average just under 4 s. The counts are cut0's own |
| Cold open | The film's first title starts 3 s to 4 minutes in, and what plays before it was filmed at least an hour after what follows it | [Cold open](https://en.wikipedia.org/wiki/Cold_open): one to four minutes. The hour is cut0's own |
| Punch-in | The same view, 1.15 times as large or more from the cut on | cut0's own |
| Dissolve, fade, dip to colour | The version says so | The version |
| Slow motion, time-lapse, speed ramp, freeze frame | The version plays a shot at 75 percent of its speed or less, at four times or more, at speeds that differ by half inside the shot, or holds one frame | The version; the limits are cut0's own |

## What is not found

These need to know what is in the picture, what is meant, or what a viewer feels, so they stay the
word of the agent that names them: a match cut by shape or look, cutting on action, a reaction shot, a
callback, a smash cut, a hidden cut, voice-over against sound from the scene. Wherever cut0 shows an
agent's word for one beside its own, it is marked as the agent's (`measured: false`, and on the screen
"Reaction shot, its agent says").

For a version followed from a work folder the file says nothing about its songs, so cut0 finds no
montage and no cut on the beat in it. A J-cut or an L-cut is found where a shot says where its sound
starts and ends (`sound_in`, `sound_out`), or when the file names its Final Cut project (`fcp`) and that
project holds the same shots, frame by frame. Everything else is found when the file says it: the clips
and their places, `trans_out`, `speed`, `scale` and `titles`. See
[Follow a work folder](../how-to/work-folders.md).

## Where they are read

- `cut0://shots/<project>/<version>` and `/api/board/shots`: each shot that uses one carries
  `techniques`, and the version `techniques` (`counts`, and `whole` for a montage or a cold open). A
  version made from another says how it differs from it in `techniques_changed`.
- `cut0://compare/<project>/<a>/<b>` and `/api/board/compare`: `techniques.changes`, one line for each
  shot both versions hold that differs, such as "The sound comes in 12 frames before the picture. b4
  had them together." Against the version it was made from: "The version before had them together." Only
  where both versions settle it, so never for a technique cut0 cannot say is not there: a cutaway, a hit
  point, a punch-in, a time-lapse, a speed ramp, a freeze frame.
- `/api/board/techniques`: where each technique stands in the film and in its other versions, which is
  what the Techniques view shows. See below.
- `/api/board/explain`: each method of a part says whether cut0 found it (`measured`), where first and
  how often. Read with the same function as `/api/board/techniques` (`src/played.mjs`), so that the two
  name the same techniques for a version, what the camera does included. A camera held by hand is named
  there only where cut0 found nothing else.
- An ask that names a technique ("J-cut here") reaches the agent with what it means, the shot it points
  at and what is there now: see `ask_agent` in [Owner actions](owner-actions.md).

One technique: `concept`, `label`, `shot` (or `shots`, first and last), `at_s` and `at_frame` in the
version, `to_s` and `cut_s` where they differ from it, `numbers`, `line`, and `measured: true`.

One that happens where two shots meet also gives `play_from_s`: the moment in the version to play it
from, 1.5 s before the cut, or before the sound that comes in ahead of it. From the shot's own start on
there would be nothing left of a J-cut to hear. The second and a half is cut0's own: long enough to have
the sound of the shot before in the ear, short enough that the cut comes soon. Space on a shot in the
storyboard starts there; the shot stays the one in hand until its own picture comes.

The movie cut0 makes of a followed version plays `sound_in` and `sound_out` as the file gives them, so a
J-cut that is named is also heard. The file for Final Cut Pro of that version (`export_fcpxml` with its
`version` alone) has them too.

## Where each stands in the film

`GET /api/board/techniques?project=` gives `film`, the techniques in the versions the film is made of, and
`other`, those in its other versions. For each: `concept`, `count` and its `places` (at most 60). A place
is the version and its part, the number of the shot there (`shots`, first and last, for one that takes
several), the clip and what is used of it, and when it plays.

A place says where it comes from. `measured: true` with `line` is what cut0 found. `measured: false` with
`said` is what an agent called the shot in its work file or on its version, in its own words. Measured
places come first, and a technique both found and named on a shot counts once, as found.

- The film is the version picked for each part, as it was picked, and the newest where none is picked.
- The same moment of a clip counts once, however many versions use it: in the film if it is there, else in
  the newest version.
- Moves of the camera (push-in, pull-back, pan and tilt) come from the analysis of the clips. They count
  from 2 s inside the shot, and a camera held by hand only where the picture moves a lot and in many
  directions. They stand last.
- A hard cut is not listed.

## How often it is wrong

The rules are tried on made-up versions that set out to fool them (`test/techniques-on-shots.test.mjs`),
where the truth is known from how each was made:

| Rule | Made-up set | Right | Wrong | Missed |
| --- | --- | --- | --- | --- |
| J-cut and L-cut | 3000 versions | 4602 | 0 | 45 |
| J-cut and L-cut, from a version file | 1000 files (`test/followed-sound.test.mjs`) | 2305 | 0 | 0 |
| Whether a sound is loud enough to be heard | 4000 stretches, some silent beside a loud one | 2388 | 0 | 21 |
| Jump cut | 3000 takes | 1489 | 6 | 137 |
| Cut on the beat | 39778 cuts made without the song | | 85, in 12 of 2000 versions | |
| Cut on the beat | 39772 cuts made to the song | 34370 | | 5402 |
| Match cut | 20000 cuts between clips whose cameras move at random | | 149 | |

These sets say how well a rule follows its own definition. Whether an editor would call it the same is
not measured.
