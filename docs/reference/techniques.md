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

## With it and without it

On the Film page, and under Footage where the newest cut has it, a technique is shown on the shot itself, twice: as it is,
and without it. cut0 makes both on this Mac once you open or press it, from the clips the cut was made of, at the same loudness and with the same seconds around it, so
that only the one thing differs. The rule for each is in `src/without-it.mjs`, and the tests compare the two by their
pictures and their sound.

A clip is read from where cut0 has it. A picture or a sound that is no clip of the film, as one an agent rendered, is read in the film's own
folder, in its folders of footage and in the folders you have cut0 follow for it, and nowhere else, whatever a list
names. One that cannot be read, or is gone, matters only where it is seen or heard in the seconds that are played, and there it is taken from
the movie of the cut: a picture as it stands there, a sound for as long as it plays, with all that is heard with it,
where that is the same with and without the technique. It is not where the technique changes the sound under it: an L-cut
under a sound cut0 cannot read has no clip without it, and the page says which kind of file is missing and why. A clip you hold back
is taken from nowhere.

What it is and what it is for is one sentence of at most twenty words, the same wherever you read it (`definition` in
`src/concepts.json`). While it plays without it, the sentence is what is lost at that very place: "Without it, the birds of
the shot before stop at the cut." What is heard there is named where cut0 knows it: a voice, or a sound with an ordinary name.
Under it is what was measured there. For a hold that is how much longer it is than any shot around it; that the camera
stands still in it, or moves at most half as much as in each of them; and that it is the quietest of them, by 3 dB or more with all that is
heard there, a song too. What was not measured of each of these shots is not said.

| Technique | Without it | Where to try it: what cut0 looks for |
| --- | --- | --- |
| L-cut | The sound of the shot before stops with its picture | A shot whose sound goes on after its cut: somebody still speaks, or it is louder than what comes next |
| J-cut | The sound comes in with its picture | A shot whose clip is heard before its picture begins: somebody speaks, or it is louder than what is heard there |
| Hold | The shot ends after as long as the shots around it stay | A shot under 5 s whose clip goes on for at least as long again with the camera still |
| Match cut | The same second shot from a moment where its camera goes another way; none where there is no such moment | Two shots where the camera moves the same way at the end of the one and, at another moment, in the clip of the other |
| Jump cut | The shot plays straight on | A shot of 3 s or more in which the camera stands still for 5 s |
| Pan or tilt, push-in, pull-back | The same clip, for as long, from the moment nearest to it where the camera stands still. Where it never does for that long, from the moment where it is calmest, when it moves there at most a third as much as in the shot and makes no move of its own; where such a moment is shorter than the shot, and 2 s or more, both clips end with it. Else none | Clips in which the camera does this for 1.5 s or more, and that this cut does not play there |
| Camera held by hand | As above | None: nothing measured says where it would do good |
| Cutaway | The picture stays on the shot | A shot of 5 s or more in which somebody speaks over one picture |
| Punch-in | The view stays as wide as it was | A still shot of 2.5 s or more that was filmed 1.4 times as large as the film or more |
| Dissolve | A straight cut | Two shots filmed six hours or more apart, with a plain cut between them |
| Dip to colour | None: a cut's list has no word for it | As for a dissolve |
| Fade | The picture is there to its last frame; none for a film that comes up out of black by itself | The end of the film, where it is a plain cut |
| Slow motion | The shot at its own speed | A shot filmed with about twice as many pictures a second as the film has, or more |
| Time-lapse | The shot at its own speed, for at most 20 s | A clip in which the camera stands still for 20 s or more |
| Speed ramp | None: a cut's list does not say how the speed changes inside a shot | None |
| Freeze frame | The shot moves on | None: which moment is worth it is not measured |
| Cut on the beat | Every cut there comes between two beats | A cut 3 to 6 frames from a beat of the song |
| Hit point | The picture comes a second after the music | A drop or a lift of the song in the middle of a shot |
| Montage | Its first shots alone, each long enough to fill it | None: five shots are not one place |
| Cold open | The film begins with its title | None |

The steps in Final Cut Pro are in `src/craft-words.json`, each with the page of Apple's user guide it was held against.
They hold for Final Cut Pro 12 and 13. A cut on the beat and a hit point are not named on the Film page (a cut's list
does not say what the song does), so there they have no clips; the rules above hold for them all the same.

What you met is kept on this Mac for you alone, over all your films: a technique is met when its sentence stood where you could see it for two and a half seconds, when you saw it
without it, or when a note of yours asked for it by name. Then its name is enough, and it is there when the film
stands still on the shot: it does not come up by itself while it plays, and on a shot that uses two, the one you have not met
stands first. The name of one you have not met comes up on the
picture once in a film, and its sentence stands under one shot at a time until you had the time to read it. Which cuts have it is kept too, to say "It is in The harbour
too."; that alone does not make it known. A film of which no clip and no folder is on this Mac any more is not named.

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
  what Techniques on the Footage page shows. See below.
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
