# What fits here

For any place in a cut, between two shots, in place of one, before the first or after the last, cut0 says which few pieces
of the footage fit there best, with their exact seconds, and why. An agent asks with one address:

- `cut0://fits/<project>?after=12`: after shot 12 of the newest cut that was sent. `before=` and `instead_of=` are the other two.
- `cut0://fits/<project>/<cut>?after=12`: in another cut, by its name, or in a version of a part (`b12`).
- `need=` says what is wanted there in words (left out, in place of a shot: the reason written for that shot), `long_s=` how long
  the piece has to be (left out: as long as the hole, the shot whose place it is, or shots of this cut mostly are), `most=` how
  many pieces (5), `without=time,song` leaves kinds of fit out.

The person and the agent decide. Nothing is put into a cut, nothing is written, and a piece has to be looked at before it is used.

## What is held against the place

Each kind is measured, and none is a taste: the code says what is held against what, and not how much it counts. What was not
measured of a clip counts neither for nor against it. The kinds, by the names `without=` takes, are in `src/fits-kinds.mjs`:

| Name | What |
|---|---|
| `time`, `place`, `camera` | how near the shots around it, and in their order, it was filmed, and where a clip does not say when, by the date or the number in the name of its file; at the same place (told to the owner only); with the same camera |
| `looks`, `light` | how like the pictures and the words for them are to the shots beside it and to the rest of the part; how light, how warm, how coloured |
| `new` | not in the film yet, not nearly the same as something in it, and whether something is seen for the first time |
| `movement`, `eyes`, `size` | at the very second of the cut: whether the movement runs on, whether one looks at the same spot, whether the size of the shot changes |
| `who`, `sound` | the same people, or as many; words, laughter, how loud |
| `song` | as lively as the song is at that second, both held against their own footage and their own song |
| `strong` | what happens in it (the ranked moments), how good the picture is, how still, how sharp |
| `story` | the words said of the part (its line, its role, the plan), and what is asked for there, against what was written of the clip by who looked or by a model, and what its pictures show |
| `room` | how much longer the clip is than the place, and whether it is a photo |
| `edges` | which seconds of the clip: how soon after the seconds seen last, whether a word is cut, how near its start or its middle, whether its strongest moment is in it |

A clip the film shows already is held against a place too: how many shots away it was seen, and the seconds that go on from where it
was seen last or lead up to where it is seen next.

## How much each kind counts

It is worked out from the shots of the cut itself: at every shot, what set the clip that was taken apart from those that were
not. That is the plain model of a choice (McFadden, 1974). Its weights can be read, and the answer says which kinds count most.
A cut with fewer than 24 shots says too little: then the newest cut that was sent of the same film is asked, then the
person's other films, as far as whoever asks hears of them, and where there is none, every kind counts the same. `rests_on` says which it was.

**Which seconds of a clip are proposed** is one question with one answer, the same as that of `cut0://seconds/<project>/<clip>`
([What happens when in a clip](../explanation/media.md#what-happens-when-in-a-clip)): by what happens in the clip, by what the seconds that were
taken in this film have more of than the rest of their own clips, and by how a piece would stand beside the shots around the place (whether the
movement runs on, the eyes, the size, the light, the song, the same person, and where the film goes on with the clip). How much each of these counts is learned
together, from the same shots. `seconds_rest_on` says from how many shots
that was learned and what stands out in them, or that nothing does. Of a clip that is in the cut already its own shots teach nothing. Of a clip of which nothing was
measured second by second they come from the place alone. They never go over a cut inside the clip or into a part that is held back.

## What comes back

`line` first, then up to `most` pieces: `clip`, `what` is seen in it, `from_s` and `to_s`, `why`, `but` where something
speaks against it (it is in the film already; somebody in it asks to stay out of the video), and `other_takes` of the same moment, so that five
pieces are five different answers. `or` has up to two other pieces of the same clip, `"12.4-15.4: a face is near"`, none of them the same seconds again, each
with what it has that the others have not, and `only_here` says that of the first: which of the three somebody would take is not known, so look at each and take one. A clip the person said stays out is not proposed, nor one that is known
from a Final Cut library alone, with no file cut0 has.
With `need=` the seconds of a clip in which it is seen are the ones proposed, and where those cannot be used `but` says when it is seen.
Where nothing that is known of the footage has a word of it, nor a picture to look for it in, the line begins with that, and the
order is the one without it. Where only the pictures speak for it the line says so: they always give an order, also of what is nowhere.

An agent is answered with what it may read: a version, the name of a part, a sentence about it, a reason or the seconds of a clip that are kept from
it are not there for it, and what was learned with a reason answers only who may read that reason. Of the person's other
films nothing private is learned from for it. `not_shared` says so first where what
people say or private records are left out.

`fits_well` is false where even the best piece is less near to what stands beside the place than nine in ten shots of the cut
are: then nothing is there that fits, and the line says so. What `need=` asks for does not count in this: a piece that shows it can
still be of another place and day than the shots beside it. It is null where nothing was learned from a cut yet.

A version that leaves a hole hears of it when it is saved, with the address to ask.
