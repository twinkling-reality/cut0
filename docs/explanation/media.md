# Media analysis

cut0 analyses footage on the owner's Mac with ffmpeg and Apple's frameworks, and keeps the results
as observations an agent can read. Agents never get the footage itself.

## Ingest

Ingest runs as background jobs, in this order:

1. **Proxies** for every file a browser cannot play as it is: H.264, never above the source's bit
   rate; HLG to SDR; 60i camcorder footage to 59.94p with square pixels.
2. **Analysis**:
   - loudness: EBU R128 and a 50 ms momentary curve;
   - motion and held frames;
   - sound events (SoundAnalysis, also exposed as merged `[from_s, to_s]` measured facts under unified range fact search). Listened to three times: as
     it is, as loud as somebody near by, and the voice alone, so that a quiet or far voice and a laugh are heard too (see
     [A quiet voice](#a-quiet-voice));
   - speech to text (SpeechTranscriber), only where speech was heard, with word-level `[in_s, out_s, word]` timings and local unnamed acoustic speaker turns (`speaker-1`, `speaker-2`, ..., `speech.turn`, see [Who is speaking](#who-is-speaking), zero cloud, zero names, strict hold muting), searchable catalogue-wide via `/api/board/speech` and `cut0://speech/<project>`;
   - who says it, where the owner has faces looked for (`vision.faces`): the lips of every face in a turn of speech are
     measured 15 times a second, and set against how loud the voice is (`speech.face`). The turn is a face's only where
     its lips follow the words for 4 seconds or more of that voice, closer than on any other place of the turn, and no
     other mouth does. Each turn has to go with that mouth by itself too, as one number may be given to two voices. Else it is not known, with why: no face is seen, the mouth does not move with the words, more than
     one moves, too short. It needs about half as long as the speech it looks at, at most 90 seconds of a clip. For
     clips taken in before, run the layer `faces` again. Measured on made-up mouths and four voices: of 13,500 turns said by
     a face in the picture 12,594 were given to it and none to another, of 4,500 said by nobody in it 3 were given to a
     face, of 4,500 that two said together 22 were given to one of the two. A face that says other words than those heard (dubbed, or a voice laid over a talk) is taken for the
     speaker in up to 3 of 100 turns of 5 to 8 seconds. On real people it is not measured yet;
   - Vision labels once a second, read from the proxy for sources above 2560 px;
   - Vision feature prints for frame lookup;
   - the shape of each song (sound files): tempo, beats, sections, stops, lifts and drops (see
     [Music](#music));
   - moments: each asset cut where speech, sound, loudness or motion changes;
   - what moves in each video ten times a second, and where people, faces and their joints are five times a second
     (see [What happens when in a clip](#what-happens-when-in-a-clip));
   - the shots inside each clip, for footage that is edited already (see [Shots inside a clip](#shots-inside-a-clip));
   - what was put on it before: words, a logo, bars (see [What was put on a clip](#what-was-put-on-a-clip)).
3. **File details**: what each file says about itself, such as the camera's make and model, when it
   was taken, and where. The place is class N: only the owner's own views show it. When a camera
   writes no make tag, DJI cameras are named from their encoder tag and stream handlers. A date in an
   XMP file beside the clip goes before the clip's own ([how](../how-to/ingest-footage.md#correct-when-clips-were-filmed)).

Every reader is given a still whole, the way up it says it has and in its own colours. A HEIC or AVIF is stored as a grid of
tiles, of which ffmpeg takes one, and the readers in Python open no HEIC at all: those are given a JPEG that macOS makes of it,
the one cut0 keeps to show it where there is one.
A photo taken in before cut0 did so had the size of one tile, and one sent on as `.jpg` had a tile for its picture: when cut0 starts, the
size and the pictures of each are made again, once, and only those looks at it that failed.

A step that fails is looked at a second time before its clip is called damaged. What the decoder and the neural engine say when
other programs have them is what they say of a broken file, so ffmpeg, which decodes in software, is asked for one picture or
one second of sound. Where that reads, or another step read the clip before, the step is tried again later
([what failed](../how-to/ingest-footage.md#try-again-what-failed)). A frame the neural engine failed on is never kept as one with nobody in it.
What stays unread is said wherever the footage is told, in `find`, `cut0://footage`, `cut0://faces`, `cut0://presence`, `cut0://asset`, the brief and
`cut0 kit`: how many clips could not be looked at, why, and whether cut0 tries them again (`src/not-looked.mjs`).

A clip of which nothing can be decoded, or some seconds of the picture cannot, is called damaged (`src/damaged.mjs`): on its picture and in
its facts on the Footage page, in Settings under its folder, and to agents in `find`, `cut0://footage`, `cut0://asset` and `cut0 kit`, each time
with what puts it right: fetch the file again. Which seconds is measured with the movement of a clip, where every picture is decoded anyway: no
picture for half a second or longer, and the decoder of the processor says of those seconds that the file is at fault. A recording of a
screen, which has a picture only when something changes, is whole. Nothing that cannot be read is offered for a cut or laid in one. A clip
measured before cut0 looked for this is measured once more where far fewer pictures came out than are in the file. What a decoder makes up
in place of a broken picture, and says nothing of, is not found.

Pictures are decoded by the video chip of the Mac first: stills, picture sheets, previews, playback copies and copies with a part
blacked out (`src/on-chip.mjs`). The chip makes them small before they are brought over, by halves, so one still of a 4K clip in 10-bit
HEVC takes about 0.15 s of the processor instead of 3 to 4. ffmpeg does not turn what stays on the chip, so the turn is read from
the file and made on the small picture. HDR stays as it was filmed in a still, and is made SDR in a playback copy, as before.
Clips of 1280x720 and less, interlaced or mirrored ones, and kinds of picture the chip does not take are decoded by the
processor. So is a file where the chip fails, says something about it, or gives a green picture or none. An HDR clip the chip cannot
decode still gets its colours made on the GPU.

Only sound streams ffmpeg can decode are mapped, and the largest decodable video stream is the
picture. A video whose sound cannot be decoded still gets a picture-only proxy and poster, with
`sound_status` `"no decoder"`, while its sound and loudness jobs are skipped. File details jobs are
queued only for local, unheld media files. Folders of derived files (frames, thumbnails, proxies,
render files) are skipped, and so is any folder an ingest names in `skip`.

## The number of a clip

Every clip of a film has one number, `#358`: under its picture in Footage, beside its name, and in every answer that hands a
clip to an agent. Typed in the search of Footage, `358` or `358, 650` finds those clips. An agent writes `#358` wherever it
may name a clip. It needs the `#`, as a file may be called `358`.

The number is written down with the first file of the clip that comes into the film, and stays when folders are added, taken
out or added again. Another file of the same clip goes by the lowest number of theirs, and is found by its own too.

A clip gets the next free number, unless the files of its folder carry a running number of their own at the start of their
names (`662 21.29 Drive.mov`). Then it has that one. They do when the folder has at least 5 files, 9 of 10 begin with a number
that no other clip of the folder has (up to five digits, then a space, `_`, `)`, `.` or `-`, and no digit after these two),
the numbers lie no wider apart than 20 times as many as there are files, and no other clip of the film has one of them
yet. It is the whole folder or none of it. The numbers cut0 gives go on after the next full thousand then, so that the
folder has room to grow. In a film from before this, the folder with its own numbers has them even where another came first.

## Where a clip came from

A clip is in every folder one of its files lies in, and counts in each. Under Folders in Footage are the folders that were
added, or where that is one, the folders in it. Settings says of each what it brought: `460 files · 266 new · 194 already
here`. New are the clips that came into the film with it, already here the files of clips that another folder had brought or
that lie in it twice.

Of such a file only the steps are queued that are not done in this film. The small copy, the poster and the hash are of the
file, not of a film, and are made once.

## The same file in two films

Each film has records of its own, but a file is measured once. A step that finds its answer for the very same file in another
film writes it down for this one, at the same moments and as private as it was, and measures nothing. While it runs for one
film it does not start for the other, and what it finds is then written for both. When cut0 starts, it first writes down all
that waits in one film and is known from another.

It is measured again when anything it hangs on differs: the version of the program or of macOS, the settings of the step
(`src/ingest/asked.mjs` holds them), or what it goes by in this film, as the words go by where speech was heard. It is also measured
again when a part of the clip is held back, when it was measured before a hold on the clip came or went, when a record of it
is for you alone, and when you ask for the step again. Faces are taken over only for a film in which you have them looked for.
Whether what is said may leave this Mac is still each film's own setting.

Such a run says `read_before`. An agent that reads the run is not told so, as it would then know of the other film. The file details
and the moments are made for each film: they come from its own folder and its own records, and take next to no time.

## Is all of an album here

An agent asks `find` with `album`: the names of the album's files, or how many it has and the folder it was saved to. The
answer is one line, `Album 460 · Here 458 · Missing 2 · Also in First Album 194`, with the names that are missing. Names are
compared with no ending, in every folder of the film, and nothing is downloaded. A file that is here and could not be read
is Unreadable. A name the album has more often than there are clips of it is Unsure, as two cameras can count alike. What the
owner holds back counts as missing. A file that was renamed is not found by name.

## Scheduling

Jobs are scheduled by resource: so many encodes, decodes, CPU and GPU jobs at once as the Mac's cores and
memory carry, niced, plus light jobs (file details, library reads) that need not wait for the proxies.
Each then asks the gate that all heavy work on this Mac goes through: previews, exports, finished films and
what agents run with `cut0 run` ask it too, so together they keep to the jobs at once, the memory and the
time [you allow](../how-to/limit-heavy-work.md). Nothing new starts while the load is high or less memory is
free than you keep. A job over a limit is stopped with every program it started. Every proxy comes before any analysis, but for a song, which is listened to right away, and for what is said in the clips, which is heard and written down one clip after the other while the proxies are made. Proxies run at
utility QoS and the analysis at background QoS; the first look at new footage, what else a first cut is made from, the look that makes its
pictures searchable, and every movie somebody waits for (`cut0 kit`, a version made to play, a cut with and without a
technique, the film file, a preview that an agent asks for) are only niced, as a busy Mac gives either QoS few cores even while others are free. The
job picker reads an index, not the whole queue.

Over the load limit what you wait for after adding footage still starts: its clips are found, the small copies
made and the frames looked at, two at a time, and then its pictures are made searchable, one clip at a time.
While 90 percent of the cores' time or more was in use over the last seconds, each of these steps goes on one
clip at a time, so that a Mac that others keep full for hours reads your footage too; one that ran out of time is
tried again when there is room. Over the load limit all of them are only niced:
at utility QoS a full Mac gave a small copy so little that one of 10 s took 109 s, and 11 s niced. The load counts every
thread that waits for something, and can stand far over the number of cores while many of them are free.

So the other steps go on over the load limit too, but slowly and behind these: two at once of all kinds while cores are free, at
utility QoS, and one at background QoS while they are all in use. What is caught up on for footage from before comes last. None starts while a
first step could start in its stead. They leave one of the [jobs at once](../how-to/limit-heavy-work.md) free, so with
only one job at once they wait for the load, and one of them is stopped and done again later when a first step finds no place. One
that runs out of time while all cores are in use has not used up a try, and waits until some are free. Only the
model on this Mac that describes clips waits for the load to go down. The memory is looked at first and can always say no. A
limit given with `--load-limit` holds all of this back too.

Where the SigLIP 2 files are in the data folder, each clip and photo is made searchable by what is in
the picture (`visual-embed`) once its frames have been looked at. While more new clips wait for this, each
has the frame in its middle looked at, and the rest when all have had their turn: on a busy Mac a
frame can take ten seconds, and so the whole of a film can be searched early. A search of the pictures says in
`looked` how many clips it searched, of how many of them only the first frames, and how many it could not
search yet. The ones that came in before are
queued at the next start, behind everything else: one at a time, and only while no other job is queued or
running and no preview you asked for waits. Of all that waits there, whatever it is, the quick ones go
first, then the shorter clips, and of two that are alike the newer one. A folder counts as read in
without it.

A clip is looked at in lots of 4 to 32 frames, each of about half a minute at the pace of the one
before, and each lot is kept. Between two lots the job stops, and goes on from there later, when the Mac
is short of memory or, for clips from before, when newer work waits. A step that ran out of time, as on
a Mac that is very busy, is tried again by itself up to three times before it counts as failed.

## Asking the footage

One sentence asks for what is seen, said and heard, who, where, when, how it moves and feels, and what
the film does not use yet, all together: "quiet moments by the water with two people, not used yet".
`find` takes it in `phrasings`, `cut0://footage/<project>` in `q`, and the field of Footage as it is
typed. It is read on this Mac by written rules (`src/footage/sentence.mjs`), without a model:

| Piece | Said as | Held against |
| --- | --- | --- |
| used | "not used yet", "already in the film" | the film as it plays |
| people | "nobody", "two people", "a crowd", "Mia", "without Jon" | the people counted in the pictures, and the names the owner gave |
| place, day, time | "at Alder Lake", "the second day", "in the evening", "the last evening", "on 14 June" | the names of the places, yours and those that were handed over ([Places by name](#places-by-name)), and the camera's clock. The last evening is that of the last day that has clips in the evening |
| sound, feel, light | "quiet", "loud", "calm", "wild", "golden light", "dark" | the rest of this footage: more than most is on that side of three fifths of its seconds. Under 3 LUFS tells nothing apart, and where nearly all of it is alike, what is as quiet as any is what is quiet |
| camera, framing | "the camera pans left", "shaky", "from a drone", "close up" | how the camera moves and how near it is |
| shape | "upright", "horizontal" | how high and how wide the clip is |
| speech | "nobody talking", "somebody says cherries" | what people say, where that is shared |
| the most | "the loudest moment", "the longest clip" | one measure of the whole footage, the first five |
| words | everything that is left, "the sound of bells", "no rain" | what every shot is described as and what is recognised, heard and said in it, under other names for the same thing too: a couch is a sofa, and cherries are fruit (`src/footage/meanings.mjs`) |

Where somebody looked at the footage and wrote down what happens in each clip ([Happenings](happenings.md)), that answers first:
"who falls into the water", "the kite finally flies", in the words one would type. The words count by how few clips have them,
everyday words for the same doing stand for each other (`src/happenings/deeds.mjs`), the second it happens at comes with the clip, and
of several takes of one happening the best stands first. The pieces above still hold beside it: "Teo falls into the water,
not used yet". What a chat or the person wrote of some seconds, as a line, a label or a claim, comes before what a model wrote,
with those seconds. What was only labelled comes after.

**A word for what somebody does** is told from the thing of that name. "Somebody falls" finds "one falls onto the carpet", and
not the falls, the light that falls on a table, a day trip or slip-on shoes. "The falls" finds those and not who fell. `read_as` says which of the
two was understood. Where nobody is said to do it, nothing fits, however much of the rest a clip has: that comes near, with what it lacks
(`src/footage/mishaps.mjs`).

**Short events may be missed.** A model describes a clip from a few stills, and a fall that lasts a second lies between two of them. Asked
for something so short (a fall, a jump, bloopers), the answer says how many clips are known from stills more than 1.5 seconds apart that nobody
looked at, how far apart those are, and that they have to be looked at.

**What is funny or went wrong** nothing measures, and no answer rates it. "Funny moments" and "bloopers" find what was seen to
happen: that somebody falls, spills, drops, misses or fools about, by the words of who looked before those of a model
(`src/footage/mishaps.mjs`). `why` has the word as it was written ("what happens in it: falls"). For "funny" a laugh that is heard comes
last, and `looked_at: false` says that nobody saw what it was about. Where nobody wrote of such a thing the answer says so, and that the clips have
to be looked at first.

**Who saw it** stands beside what is seen in every answer that hands out clips or seconds of them: `by` names a model
(`claude-sonnet-5-6, from stills`; `the model on this Mac`) or the person, no `by` is an agent who looked, and `looked_at: false` says that neither
an agent nor the person did.

A clip fits when every piece is there, and its seconds are those at which they are there together. `why` says
each in plain words: "two people, water, quieter than most, not in the film". The description of a shot that says
"the camera pans" is enough for that too, whatever the measures say, and a shot described with every word of the question
fits. One word alone, that a street is "quiet", does not make it quieter. Where fewer than five fit, up to five that have at least half of it are given under them (`near`), each with what
it lacks, and where none fits the answer says which piece left nothing (`emptied_by`): one that no clip has, or one
without which some would fit.
Some things macOS has a name for in a sound and none in a picture; rain is one. Where such a word leaves nothing and not every
clip is described, it is never said that no clip has it: a clip may show it (`only_heard`), and the clips in which it is perhaps
heard are named to look at (`may_have_it`).

What fits stands in the order of the words as they were typed: all of them in the description of one shot before some of
them, a word that stands in few shots before one that stands in most, and the word itself before another name for it. The
seconds are those of that shot. Small words ("camera", "behind", "background") stand in so many descriptions that they
choose this order and not what fits; the answer names them (`order_only`).

A guess never fits, it only comes near: a sound that was not sure (under 0.6, or under 0.5 where it goes on for three
seconds, for noise alone sounds as much like rain or the sea), a word that is only spoken where the thing is seen, heard or
described elsewhere in the film, and the first half of a name for something else, as in a rain jacket or a water bottle.

A thing cut0 could not look at (no clock, nobody counted) is never said to be missing: those clips are counted apart. A
word that is not there makes the answer empty where macOS has a name for the thing; any other word nobody knows
here narrows nothing, and the answer says that it was left out. Of a picture the five surest names are
kept, and every other of which macOS is at least 0.4 sure (of clips read before that only the five, and they are not read
again for it), so it is never said that a thing is not in it, only that nothing is recognised as it, and what is known by
its kind comes near: asked for a lake, the clips with water, "but nothing says lake".

Where the files that search pictures by words are on this Mac, a word that nothing here is known by is looked
for in the pictures themselves too: a clip with a picture that stands far out of all the film's own for it comes
before those as good, its `why` says "a picture in it looks like kiosk", and it is never said that the thing is
there. The first such word waits up to six seconds for the program that reads it. A typing mistake is mended by
the words of this film, and said.

## Search

The owner's search matches words, and other phrasings of the same question, by stem in speech
lines, sound events and Vision labels at their own times, moments, a song's sections and marks
(kind `music`: "music section", "music stop", "music stop silence", "music lift", "music drop
lift"), the owner's words, claims and notes. Answers are moments (asset, time range, kind, and the
text with the matched words as offsets), grouped per asset with a count, and paged. They rank by the
words matched, then the owner's words and notes, speech, moments, music and claims, Vision labels,
and sound events. Unsure sound events are left out, and so are held media and held ranges. A clip is
found by its name too (kind `name`: the one the owner gave it, else its file's) when every word typed
is in it, held or not. Agents do not search names.

macOS names what it sees and hears in its own codes (`sunset_sunrise`, `balloon_hotair`). cut0 keeps
them as they came and says them in plain words, from one list (`src/board/label-words.js`): "sunset or
sunrise", "hot-air balloon". A name that is not in the list is said as it stands, with spaces. Every
search finds a clip by either, and two names with one word are counted as one thing.

## Music

Each sound file ingested (a song under the film) is measured locally by `cut0-extract music`, with
Accelerate and no trained model, after SoundAnalysis has listened to it. The sound is decoded to
22050 Hz mono first, at most its first 30 minutes, with any held range silent. What it measures:

| Observation | What it holds |
| --- | --- |
| `music.tempo` | The tempo in BPM, its confidence (0 to 1), the tempo curve `[[t, bpm], ...]` where it changes and the meter (3 or 4), or why there is no tempo (`no_beat`). A summary of the whole file: not kept while any part of the file is held. |
| `music.heard` | The level of the whole song and of its voice alone every 0.05 s, and how much each second is like singing or talking ([where a song is sung](#where-a-song-is-sung)). What is held back is silent in what is heard, and not told. |
| `music.beats` | Beats and downbeats in seconds, and the meter; the downbeats are a guess at the bar. Under a held range, the beats inside it are dropped, and so is the meter. |
| `music.section` | One range per section, covering the music, each with a confidence and its level in dBFS. |
| `music.phrase` | Musical phrase starts (4- or 8-bar harmonic/novelty phrase boundaries snapped to downbeats with `bars`, `downbeat_index`, and confidence). |
| `music.entry` | Ranked clean song entry points (`intro`, `drop`, `lift`, `phrase_start`, `pickup`, `downbeat`) with score and downbeat/phrase metadata. |
| `music.ending` | Natural cadence, decay, resolution, or stop exit points (`kind`, `decay_db`, confidence) for ending a song cleanly without cutting mid-phrase. |
| `music.mark` | Ranges where the music stops (`stop`, or `silence` under -60 dBFS), lifts (`lift`: the next 4 s at least 6 dB above the 4 s before) or drops (`drop`: a lift where the bass comes back), each with a confidence and the depth or rise in dB. |

Local on-demand lyric line alignment (`POST /api/board/lyrics`) aligns owner-supplied lyric text strictly in memory against local vocal/speech timing and musical phrase/onset structure. Raw lyric text is never written to `events`, `observations`, `claims`, `range_facts`, `calls`, FTS tables, WAL, or log files; when persistence is requested, only text-free `lyric_line` timing slots (`line-1`, `line-2`, ...) are stored as range facts.

Sections and marks belong to the run that measured the beats: when a newer run finds none, the
older ones are no longer given out.

How:

- **Input**: the channels averaged, samples that are not numbers taken as silence, samples past full
  scale clipped to it, and a DC offset removed (a high-pass at 10 Hz).
- **Onsets**: spectral flux over 40 Mel bands, in frames of about 46 ms every 5.8 ms.
- **Tempo**: the flux's autocorrelation in 8 s windows every second, weighted toward 120 BPM, and a
  path through them that changes tempo only where the music does (40 to 300 BPM); then the path
  again, weighted toward the tempo the first one holds longest. The second is taken where the two
  differ for 12 windows or fewer (a riff accented every dotted quarter keeps the beat), or where it
  is half the first's tempo and every other beat of the first has little of the sound under 2 kHz
  (the first counted the hats between the beats); elsewhere the first, so a song that moves from
  120 to 180 BPM is followed. The confidence is
  how well the flux repeats one, two, three and four beats on along that path; under 0.3, nothing
  is claimed ("no steady beat"), and under 4 s nothing is measured ("too short").
- **Beats**: Ellis's dynamic programming (2007), following the tempo path, each beat then placed
  where its sound starts (the steepest rise of the flux just before it).
- **Tempo curve**: the tempo of the beats themselves; another tempo starts where three beat
  intervals in a row agree with each other and differ from the tempo before by more than 4 percent.
- **Downbeats**: the beat of the bar where the chords or bass change, after Goto (2001) and Davies
  and Plumbley (2006); with nothing held between the beats, the accented beat. A path through each
  beat's place in a bar of 3 or 4 lets the bar move (a bar of two beats, an edit). The song's meter
  is the one that path holds longest; a stretch in the other meter keeps it when it lasts 8 of the
  song's bars or more and its downbeats are clearly stronger in it (a waltz with a bridge in four),
  and a shorter one is read in the song's meter (a riff that repeats every three beats). Each
  stretch is as sure as its downbeat place leads the runner-up: the chance of a lead at all (a
  Bayes factor at even odds, against the noise of the cue within a place), times how much likelier
  that lead is its own place's. Where nothing marks the bar (drums with no chords or bass, the kick
  on one and three alike), it falls the longer the song. Downbeats are given only where it is 0.1
  or more, and the value itself is not given out: it says how clearly the cue picks a place, not
  that the cue is right (chords pushed ahead of the bar give sure and wrong downbeats). So the
  downbeats are a guess at the bar, to check against a stop, a section start or the owner's own
  bar grid before a cut is placed on one.
- **Sections**: Foote's novelty (2000) on the self-similarity of 0.25 s blocks, boundaries at least
  4 s apart, placed on a downbeat, or where the music stops.
- **Stops**: the level 25 dB under the music of the 4 s before, for at least 0.5 s and 1.5 beats.
- **Drops**: a lift where the bass, at least 10 dB under its usual level, comes back. This is a
  simple rule, inspired by Yadati et al. (2014) but not their trained classifier.

With no steady beat there are no beats, sections or marks. A sound file SoundAnalysis hears as
speech in at least half of its windows and as music in fewer than half, or as music in under a
quarter of them, is not analysed as a song, and nor is a file over 30 minutes or footage; for such
a sound file, a run with no beats says why. A held file is not analysed. A held range is silent in
what the analysis hears, with the sound a decode can carry out of it: 10 ms more on each side (20
samples of the file, if that is longer, for a file under 2 kHz), and for a lossy file at least a
quarter second, as the copy cut0 serves pads it. A file whose sample rate cannot be read is padded
for 100 Hz (200 ms), and music analysis skips a partially held file whose rate cannot be read.
Outside that the decode is the one an unheld song gets, sample for sample. A run records what was
silent, and nothing told from a silent second is kept, its ends included.

What a run reports never depends on what is inside a held range for a lossless file (PCM, FLAC,
ALAC, WavPack, TTA), and the same holds for a lossy one whose encoder coded each frame on its own. A lossy file
was encoded with what is held in it, though, and an encoder with a bit reservoir or rate control
across the file (AAC, Opus, MP3 with its reservoir) can let it shape the rest: in tests, traces 10
to 63 dB under the sound around them (36 to 63 dB on a song), up to the whole file away. That is in the file before cut0 reads
it, the copy cut0 serves carries it too, and no pad removes it. A run records the source's codec and
whether it is lossy (`source_codec`, `source_lossy`); for a lossy file the only complete hold is the
whole file.

Where a hold sits, though not what it holds, can still change what is reported outside it: a lift
is weighed against rises in the 8 s around it, a drop against the bass earlier in the song, and
tempo, beats, downbeats and sections against the whole song, all of which hear a held range as
silence. In tests a 50 ms hold moved a section boundary 20 s away by half a second and moved 14 of
23 downbeats one beat earlier, more than 6 s away; a 16 s hold moved the tempo from 97 to 97.2 BPM
and one beat by 621 ms; and a held verse turned the drop after it into a lift.

A hold added, changed or
released after a song was measured or speech was transcribed, by the owner or by an agent's post,
has it measured again with what is held silent (and cut out before transcription), and nothing of
an earlier run is given out under a hold it did not have silent. Stale runs are checked again at
daemon start. A post whose hold the file already has, or a post that is refused, changes no hold
and has nothing measured again. Nothing
inside a held range is kept, nor a mark whose 4.5 s
on either side touch one, nor a section whose bounds' 6 s do. A
range read (`cut0://range/...`) gives the beats, downbeats, sections and marks inside the range,
and each part of a preview lists the beats, downbeats and marks of the songs heard in it, on the
preview's clock, as the preview's project measured them.

On synthetic songs with known beats (`scripts/music-eval.mjs`), beats are found within 70 ms (the
mir_eval F-measure) for click tracks from 60 to 180 BPM, a band, tempo changes (one of 3:2), a
stop, swing, a waltz, a waltz with a bridge in four, four then three, compound 6/8 (read in bars
of two dotted quarters), a sparse intro, a riff accented every dotted quarter, a bar of two beats,
a DC offset and noise as loud as the music. On average a beat sits within 1 ms of a click's start
and about 3 ms after a drum's, at 22.05, 44.1, 48 and 96 kHz. Speech-like syllables, a steady tone
and noise give no steady beat. It fails where the beat is ambiguous: half or double tempo (a beat
with sixteenth notes over it, chords only on the off-beats, a one-drop or double-time feel, a
slower part after a faster one), downbeats in drums with no chords or bass (none are given) or
with a bell playing three against four, downbeats when the chords are pushed ahead of the bar,
bars of five, and a stretch in another meter shorter than 8 bars. Under noise 12 dB louder
than the music it finds no steady beat, nor in a band 10 dB or more under a voice.

Twice and half a tempo are one tempo counted in two ways, so a song that is counted at one pace in some part and at twice
or half of it in another is given one tempo, the one that weighs most: a start of plucked eighths under a band that comes
later is no change of tempo. A pace over 185 BPM is counted in half where the beats of half of it stand as firm. A change to
another pace, such as 100 to 130 or 120 to 180, stays one. Where the whole song counts as well at twice its tempo, it may
still be told so (`half_bpm`, `double_bpm`). A song is at its biggest (`biggest` in a song map) where it steps up and
stays about as loud as it ever is for eight seconds; where its loudness was not measured, where the first of its loudest sections
starts, or steps up soon after that. Ten whole songs with one tempo each (`--set songs`): one tempo in 9
before and in all 10 now, the right one in 7 and in 9, and the biggest moment within 0.1 s in 9 and in 10. The same ten made
slower and faster, not looked at before: one tempo in 17 of 20 before and in 20 now, the right one in 14 and in 17, the biggest
moment in 19 and in 19.

Whole made songs with a voice, quiet parts and an ending are harder. Of 28 on which the loudness's part in it was chosen it finds
the biggest place within 0.3 s in 19, where the sections alone found 9; of 16 in styles kept aside in 9, where they found 4. The sections said
nothing at all of 6 of 13 recordings. Now each has a place, and none is more than 1.5 dB under the loudest eight seconds
of its song. `cut0 kit song` listens to the sound itself and finds 34 of the same 44: where the two differ, go by that one.

These sets were written with the analysis and used to check changes to it. An independent
held-out set of 16 songs, written by someone who did not build the analysis and never used while it
was designed, shows how it does on songs it has not met:

| Set | Songs | Beat F | Tempo within 4 percent | Allowing octaves | Downbeat F | Meter right |
| --- | --- | --- | --- | --- | --- | --- |
| core, own set | 21 | 0.997 | 0.999 | 0.999 | 0.94 | 1.00 |
| stress, own set | 8 | 0.79 | 0.63 | 0.87 | 0.66 | 0.88 |
| stress-2, own set | 9 | 0.96 | 0.89 | 1.00 | 0.76 | 0.89 |
| held-out, independent set | 16 | 0.80 | 0.78 | 0.97 | 0.40 | 0.87 |

(Own sets: the songs with a beat, written at 22.05 and 44.1 kHz; a range spans the two rates.)
Beats and stops are dependable on steady music. Downbeats are right about 40 percent of the time on
songs it has not met, and how clearly the cue picks a place in the bar does not tell when (its
correlation with downbeat F is 0.28, and the songs where it is clearest average about half
right), so no number for it is given out. The tempo is off by an octave at 60 and 200 BPM, 7/8
and sparse acoustic music give no beats, and meter changes and tempo jumps are often missed.

### Where a song is sung

`cut0-voice song` (`native/cut0-voice.swift`) takes the voice out of the song with AUSoundIsolation, which is part of macOS, and gives the level of the whole and of the voice alone twenty times a second, and what SoundAnalysis takes each second for. Only those numbers are kept, as `music.heard` of a file and `listen.song` of a page. A song of three minutes takes about three seconds. A song that was in the film before this is heard when somebody first asks for it.

A song that lies in the film's work folder is no clip (`src/film-songs.mjs`, `src/work-folders/songs.mjs`). Its file is kept as `song.file`, and what the music, loudness and voice steps measure of it as one `song.measured`, both of class N and beside no asset. Its id is the content id of its bytes. These are measured behind the gate as cut0's own work, which goes last. How long one takes is told from those before it. Two files are said to have the same sound when they are as long as each other to 0.6 s and their loudness from moment to moment differs by one step alone, within 0.8 dB.

`src/song-cutter.mjs` reads them. A line is where the voice is within 20 dB of the whole and 24 dB of its own loud passages, and a rest of 0.35 s ends it. The band is what is left without the voice, so that somebody who begins to sing is no band that comes in: it is in at full force where it steps up by 3 dB and is then for four seconds within 2.5 dB of its loudest. A hole is 12 dB under what was before for 0.3 to 6 s, with the band back after it.

Measured on songs made here with a voice of this Mac laid over them at known seconds. In five songs with a voice that talks, all 179 lines were found and one that is none, and half of them begin within 0.04 s and end within 0.11 s of where they were laid. A voice that sings long notes over a full band is harder: in two such songs with 100 lines, half begin within 0.08 s in the one and 0.33 s in the other. Where a line begins just after the full band comes in, the first hit of the band is taken for voice, and the line seems to begin up to half a second early. In three songs without a voice, 3 to 7 short stretches of a violin or a synthesizer were taken for one: where little of a song is like a voice and SoundAnalysis hears none, the lines are said as `perhaps` and whether somebody sings as not known. A voice made by a synthesizer is not heard as one, so a song with a voice changed beyond that is not told. No real song was used for this.

Who sings with a band hardly pauses, and one line can then go on for half a minute. A line of more than 8 s is looked through for short dips of the voice, from 0.1 s on (`splitLong`). What counts for an end is how long the dip is, whether the whole sound goes down with it, whether the voice was already fading before it, and whether the next word begins on the beat on which most lines of the song begin. Each such end is said as `likely` or `perhaps`, and so is a short rest in which the whole sound does not go down, which may be a held note that was lost. Measured on 16 made songs in which breaths of 0.1 to 0.25 s part phrases of held words under a loud band (`test/song-breaths-made.mjs`), eight of them not used to fit the weights: rests alone found 128 of 282 ends of phrases, with the dips it is 213. Of 101 ends that were added, 85 lie between two phrases, 12 between two words of one and 4 inside a word. 20 of the 292 lines stay longer than 8 s, since no dip in them says enough.

Of a cut that was sent, `cut0://problems` says from the same seconds where its songs are cut badly (`source: "songs"`): a song that begins, stops or jumps inside a sung line (`song_cut_in_line`), one that comes in 4.5 dB or more under what was heard right before it (`song_enters_quiet`), and one that stops where nothing of it ends (`song_stops_anywhere`). Each has its second in the cut and the nearest better one, in the cut and in the song. What is faded over a second is not cut, and a song 30 dB down is not heard. None of it holds a cut up. `checked.songs` says which songs were not listened to yet.

`cut0://song/<film>?for=<part>` goes the other way, from a scene to its song (`src/song-for-scene.mjs`). Each song is tried from its beginning, from every pause between its lines and every section, with every full hit on every moment that counts, and so that one of its own stops is the end of the scene. The place that measures best is told. Four things count the same: hits, words, ending and energy. In a made scene that was cut to one of two songs from its second 39.68, that song came first and was laid from 39.66. Whether a person would like it there is another question, which nothing here answers.

### Where one song gives way to another

For each place of a cut where a song begins after another one, or comes back after a while without it, cut0 tells what is heard and seen there (`src/song-changes.mjs`), in `song_changes` of `cut0://problems`, in `cut0 check <name of the cut>` and in the answer of `cut0 kit used`. It is measured and no fault, and nothing in it says whether the change is good.

- How long no song plays before it, or how long both are heard. Under 0.3 s is no gap. A song counts from its first note and until its last sound: many a file begins with a second or two of silence, and then the answer says how much earlier its row in the list begins.
- How much louder or quieter it comes in: its first second against the second before it, and against the last second of the old song. All three are LUFS of the finished film, never worked out from the files of the songs, and where the film was not listened to they are said to be not measured.
- How long it is heard until its first full hit. Where it begins after a full hit and is within 3 dB of how loud it is after that, it is full from its first second.
- How the old song was left: at its own end (also right after its last chord was struck), at a place where it can stop, between two lines, in a sung line, or where nothing of it ends. Where its map has no such place, but the song itself has become 20 dB quieter in the last 4 s and has been on its way there for 0.6 s, it has fallen silent by itself, as where the whole band stops and lets a chord ring. Somebody who sings for more than 8 s with no pause that was heard is said to be that, and not to be one line. Where the list of a film made outside does not say what is faded, cut0 listens for it: the film goes down by 6 dB in the last two seconds and the song by itself does not. A fade under other sound as loud is not heard, so it is said that none is heard, and never that there is none.
- Whether somebody speaks in the gap, and which sounds cut0 heard in its clips, from 0.6 of how sure it can be. Of a film made outside that is what its clips have, and not that the film lets it be heard. Whether the gap is silent is measured in the film.
- Whether something real counts the song in (`src/counted-in.mjs`): the beat of its first notes is run backwards, and of the sounds that begin in the last 8 beats before the first note those are told that lie within 0.03 s of a beat, with how many of all of them would lie there by chance. Where sounds begin is heard in the finished film, low, in the middle and high up each by itself, as a click is hardly louder than the sea it lies in but is heard high up. It is told only where no other song plays and the beat of the new one is known and even. In one real film three of four sounds lay within 0.01 s of a beat where a lighter had been laid on them by hand, and two of 13 at a change where nothing had been laid.
- The pictures before it and with it, with the second of each clip and what a person or an agent saw in it, and how far the nearest cut is from the first note.

A jump from one second of a song to another is no change. Where the film gets 6 dB louder or quieter at one, that is said with its second. So is a stretch of one song that is laid louder or quieter than the one before it: there only what the song itself does not do counts.

All of this goes by which second of a song plays where. Of a film made outside, only its list says that, and a list is easily wrong: where a song was cut into a file of its own first, the seconds at hand are those of that file. So each stretch of a song is first held against the sound of the finished film (`src/song-there.mjs`), by the wave, as the clips of a made sound are found (`src/inside-sound.mjs`). Where the song is there within 0.3 s of the second the list names, the list stands. Where it is not, cut0 looks for the song, goes by what it hears, keeps that as the list of the cut and says both. A name cut0 has no song of is held against all the songs of the film. Where the song cannot be found in the film, as under something much louder or at another speed, the list stands and the answer says so. A song that plays the same again after some bars fits at each of these places: where the second the list names is one of them, the list is right, and where it is none, cut0 names one of them. Where the list names no song for 3 s or more, the film is held against all of its songs too, and one that plays there is taken into the list and named: a part that came finished is easily forgotten. So "no song plays" means none of the songs of the film. Their own singing in a clip is found by nobody but who writes the list, and a clip may stand in it as a song. In three real cuts with 30 such stretches the 27 right ones stood out from all seconds beside them 13 to 140 times as far as those do from each other, and the three wrong ones 4 times, which is chance. All three came from a song that had been cut into a file before, and they began 6 s, 9 s and 171 s of the song beside what the list said.

A list may also name a sound that is no song: a last chord that rings on in a made hall, or steps somebody made. Its wave is no longer that of the song it was made from, so which one that was cannot be heard. Where none of the songs is heard in such a file and it is shorter than 30 s, as no song is (`src/film-songs.mjs`), it is kept as a sound. No song begins or ends with it then, and it is named at each change where it is heard.

On a film of 4:27 with five songs made outside cut0, the changes came out at the seconds that were measured before by laying the songs against the sound of the film, and the step a person had noticed inside one song was there with 12 dB. Nobody has checked the words on other films yet.

### A song at another length

`cut0 kit song` (`src/song-cut.mjs`) makes a song shorter or longer by joining pieces of it. `cut0 kit lay` and `lay_shots` do the same where a
story says that the film ends with the song and the song is longer than the film, or shorter than the length that was said. It looks for two stretches of the
song that are alike, not for two beats that are: what comes before the place where the song is left has to be alike to what
comes before the place where it comes back in, or what comes after, over bars, and both have to be alike close to the join. The same place in
the bar, the same harmony, the same instruments and the same loudness come out of that one measure, taken from the sound, so
nothing hangs on which beat was taken for the first of a bar. What is struck low, in the middle and high in each quarter of a beat
is held side by side too. A join counts only where it fits better than one a beat or two beside it: where that one fits
better, this one would lose or double beats, however alike it sounds. The two sides are then laid over each other, to the thousandth of
a second where their waves are alike enough, and the join goes where they differ least, just before something is struck: with
other words over the same music, that is mostly the breath between two of them. One side goes into the other over 22 ms, longer where the sound is held,
up to a quarter of a second.

Of all such joins it takes one to three (two on each side of a big moment) whose lengths add up to what was asked for, the
least likely to be heard first, and says of each how likely that is. One that may be heard is given only where there is no better.
A song begins where it begins; where a length can not be had so and nothing was said of the beginning, it begins at another part of
it, or on a bar in the middle of one, and the answer says so. Where it can be had from its own beginning only with a join that
may be heard, one that begins elsewhere and is heard less is offered beside it. The song ends on its own last chord, also where that is soft or only swells, whose ring may be faded earlier to meet the length, or with its own fade. It is big where it steps up and stays up, by its loudness and by how much of
what can be heard is filled; of a song that does so nowhere by 1.5 dB it says that there is no such place, and asks for the second. A piece is 4 s at least, and a join goes 2.5 s at least, so nothing is heard as an echo. What is
played more than once is said, and nothing is played three times where there is another way. What can not be had with nothing to
hear is not made: it says so, and gives the nearest that can be, first as long and as big as asked but faded, then others. A part
that is held back is heard by nothing here, and is in no way and in no file. A song has 15 minutes at most.

How often a join is heard is measured by a program that listens (`scripts/song-cut-eval.mjs`), on songs made for it, of which every bar,
chord and sung word is known, and on recordings under free licences. Of 100 lengths that were given, it found a join in so many:

| | plain cut at the nearest beat | at the nearest bar | `cut0 kit song` | `cut0 kit lay` |
|---|---|---|---|---|
| 16 made songs of 8 styles that nothing was built on | 68 | 59 | 0 | 4 |
| 13 recordings: songs with a voice, piano pieces in free time | 71 | 68 | 2 | 4 |
| 7 other recordings, kept aside until the end | 54 | 49 | 2 | 2 |

By what is known of the made songs, 93 of 100 joins lose no beat, go into no other harmony and cut no sung word; of the joins of the plain cuts, 8 and 26. It
costs something: of the lengths that were asked for, 154 of 176 were given on the made songs and 160 of 204 on the recordings, and something near was
offered for the others. The big moment was about 0.7 s from where it was asked for on the made songs, 2.3 s at nine in ten; on the recordings only
half of the big moments could be had, about 0.9 s from there. A song that has to begin in the middle of a part begins on the first beat of a bar six times in ten. `cut0 kit lay` gives one way only, big
to a third of a second where it can, so it takes a join that is heard more often.

The program that listens is no ear. Of joins made badly on purpose it finds 52 of 100 in made songs and about 40 in recordings it was not taught with,
of those made as cut0 makes them none in the seven, and almost none in the middle of a word. What it finds goes with what is said of a join: of those said to be heard less than once in ten times it
found 1 of 51 on the recordings. Listen to a join before a film goes out.

## Media views

A project's media comes with facets by day, device, place, kind, held state, use in the film,
sequence and observation type, each also a filter. One asset's whole record comes in one call: its
details, observations, claims, the owner's words, steps, links, posts, timeline uses and jobs.

## The small copy stills are taken from

Every clip longer than 960 on its longer side gets a small copy to look at (`src/small-copies.mjs`): 640 on the longer side, no sound,
a key frame every 15 pictures, about 1.2 Mb/s, in `small/` of the data folder. cut0 makes them in the background, one at a time, on the
chip and through the gate for heavy work. `look_at_frames` and the picture pages of `cut0 kit` read it instead of the clip, and
read the clip where there is none. Each picture in it is at the second it has in the clip, also where the rate varies. HDR is made SDR in it.

A clip with anything held back has none: the copy goes when something is held, and is made again when nothing is any more. A copy
nobody looked at for 30 days is put away with the playback copies, and is made again after somebody wanted it. They count as
playback copies in Settings. A clip whose picture begins later than its sound has none, as its seconds would not be those of the clip.
Where the pictures of a clip are over before the clip is (its sound goes on, its last picture comes early in a varying rate, its file was cut
off), the copy ends with them. One that lacks pictures the clip has is not used, and is not made again while the clip is the same file.
One that fails is tried once each time cut0 runs, three times in all.

The first pictures the pages show are tried three times too, with 5 minutes and then half an hour between (`src/not-made.mjs`). After that a page is told
that there is none and why, until the file or the second asked for is another.

## Frame lookup

Frame lookup takes a screenshot, a photo of the screen, or one frame, and finds the clip it shows,
the source time and frame, and where the film uses that moment (through the Final Cut placements).

Ingest keeps Vision feature prints of each clip: key frames about once a second, twice a second for
all-intra or camcorder footage, a still once, and a portrait frame also as its 16:9 band. No pixels
are kept. The lookup checks the closest clips by decoding their frames, finds a screen or viewer in
the picture, and gives a confidence from the margin to the next clip: high above 0.10, medium above
0.05. Copies and excerpts come back as duplicates of one media item.

Agents call `frame_lookup`; the board posts the picture to `/api/owner/frame-lookup`. The picture is
deleted after the lookup, and the activity log keeps only its size and hash.

Lookups run one at a time, the owner's first. At most 2 of one lane wait or run at once, and 6 of
all agents; one more is refused with 429 until an answer comes. The owner has 2 of their own. A
picture is read, and written to the work folder, only when its turn comes. A picture given by path
is answered alike when the file is missing, outside the project's folders, not media, unreadable
or held, so an answer tells no file apart.

## Shots inside a clip

A clip somebody edited before holds many shots. Every clip is read for the frames where one shot ends and
the next begins, but for those [straight from a camera](#clips-straight-from-a-camera), and one that is a single shot
says so. The record is `clip.shots`: the clip's frames and
rate, and its `changes`, each `{kind, from, to, from_s, to_s}`. Frames are counted from 0. `from` is the
first frame that is no longer the shot before alone, `to` the first that is the next shot alone, so a shot
runs from the `to` of one change up to the `from` of the next; for a hard cut the two are the same frame. A
`dissolve` is one picture that turns into the next, a `fade` goes through black, white or one plain colour
(`plain`: the frames of it alone), at the start or the end of the clip too. `flashes` are the first or last
few frames of a shot that are far brighter or darker than the rest of it.

The frames are made 96 pixels wide and held against each other block by block, so a camera that moves, a
flash, a strobing light, somebody who walks past and words that come and go are not taken for a new shot.
What is asked of a cut is that the picture after it is another one, not that much changed. None of these is a new shot
either: a hand right before the lens (it covers the picture from one side, where a fade takes all of it alike), a white
page or the dark (a fade leaves nothing of a picture), a place that flies past behind something held, and a quick turn in
which the camera wrote no frames for a moment. It runs behind all
other analysis of new footage and nothing waits for it. Clips that came in before are read when nothing else
is to be done, those that play in a cut first. Another file of the same recording is read by itself, since
its frames may be others.

A cut that plays a piece of such a clip is held against them: the check `shot_ends`. A piece that runs up to half
a second into another shot, or as far as 15% of a long piece, has that many frames of another shot in it, and is
said with the time to use instead and, where the shot is long enough, with a stretch as long as the piece was. One
that has more on both sides plays over the cut on purpose, and so does one that plays the other shot whole. It is
counted and no rule is needed for it to be told, and it is never a finding that holds a version back. `cut0 kit
inspect`, `cut0 kit preview` and `cut0 kit send` say the same of a film made from lists.

`node scripts/shots-eval.mjs` measures it on clips drawn by a program (`test/cut-clips-made.mjs`), of which
every change is known to the frame. A dissolve of 48 frames is found, but its ends lie a frame or two off
as a rule and up to nine at the most, since its first and last frames hardly show the other picture. What is
missed now and then is a cut inside one view that stays as it is, where only somebody small has moved.

### Where a cut takes away a laugh

The words of a shot may be whole and the laughing about them cut off. The check `laughs_cut` holds each end of a shot's sound
against what is heard in the next 1.5 s of its own clip: a laugh that goes on, or the answer to what was just said (after a question
within 1.5 s, after anything else within 0.7 s and by somebody else). And each start against what comes before it: a shot
that begins inside a laugh and leaves out the line they laugh at. It says at which second of the clip the laugh dies down. That is told
from the voice where the clip was listened to for it (some hundredths of a second), else from the sounds macOS
names, a window every half second (`fine_s`).

It says nothing where the film goes on with that sound (the same clip in the next shot, its sound laid on under another picture,
or a made sound over the cut), where the sound fades out over half a second or more, of a laugh weaker than the music in its window, or of one with no
voice near by. It is something to look at and never a fault: `cut0 kit voices` and `cut0 kit preview` say it of the lists, an agent hears it once
as it saves a version, and in the list of problems it is `laugh_cut`, after what has to be put right. On made-up clips
(`test/laughs-cut.test.mjs`) it found 583 of 600 planted ones and said nothing of 1,300 clean cuts. Of real footage it is not measured.

### Clips straight from a camera

A clip that its camera wrote is one shot with nothing put on it, and is not searched for either: only what the file says of
itself is read. That it names a camera is not enough for that. ffmpeg keeps the plain `make` and `model` of a `.mov` when it
cuts, converts or joins, and always what stands in the streams, where DJI writes its name; Apple's export keeps the plain
names of a single file, also where words were laid over its picture. (The names a phone writes are lost in ffmpeg unless it is
told to keep them, and a join of two clips made with Apple's frameworks keeps none.) So the file has to name its camera and
show no trace of another program: no other name where the program that wrote it stands, no x264 or ffmpeg in its streams, no
program as its software but a version number or the maker's own, no Apple writer in the file of another maker, and no file made
minutes after the filming ended. A clip that fails any of these is searched like every other, which costs time and nothing
else. Two things are not told of a file its camera wrote: that the recording was paused and went on in the same file, and a
date or a mark that the camera itself burns into the picture.

A clip that names its camera, and was searched before cut0 could tell this and had a cut found in it, is asked it once when cut0
starts, behind all other work. Where its camera wrote it, it is one shot from then on. What was read on it stays: most of that
is words in the scene, as on a sign.

## Something said, and what came otherwise

"Bend on two, jump on three", and they jump on two. The words are nothing alone, and neither is the jump. Three reads go together:

- **The evening.** Every clip a search gives an agent says which happening it is of, with how many clips and minutes that is.
  `cut0://happenings/<project>/<happening>` has all of them in the order they were filmed.
- **One clock.** `cut0://range/<clip>/<in>-<out>?view=clock` lays the words with their times, the sounds, the movement, the people
  and what somebody wrote in rows of half a second, so that what falls on one instant stands in one row.
- **Pairs to look at.** `cut0://pairs/<project>` puts a rule, a warning, a vow, a boast, a bet, a claim, a question or a plan together
  with what came otherwise. Each is a lead: it says what was said, what was measured or seen, and what is not known.

A pair is put together only by one of these: two or three things measured that fall together soon after (a sudden movement with a laugh or
a cry), a line that somebody wrote of the clip (it goes wrong, or the very thing is done), the opposite said, somebody saying they were
right, or a count in which most moves on another number than the rule had. A laugh alone or a movement alone never does.

It misses more than it finds. The words are matched to forms of English, so what is said in no such form is not there, and a pay-off
that is only seen is found once somebody wrote it down. On made-up evenings written without sight of the rules, before any
rule was changed for them, 10 of 24 planted pairs came back and none of 30 planted false ones. Ordinary talk with movements, laughs and mishaps strewn over
1,200 clips at random gives about 30 pairs by chance, most of them a warning and then the very thing. So an empty answer is
not that there is nothing, and a full one is no list of jokes.

## Links between moments

A question is answered three weeks later. A thing comes back. Somebody is missing from every picture until the last one.
`cut0://links/<project>` puts such moments together across the whole footage, and with `?asset=&t=` it says what could come next
after a second, or what set it up.

| Kind | What makes it |
|---|---|
| `cause` | A vow, a warning or a bet and the very thing done later, a [pair to look at](#something-said-and-what-came-otherwise), a set-up and pay-off somebody sent, or the last words before a sudden movement and a splash or a crash at once |
| `joke` | The same words again with a laugh, or one certain thing (as for `back`) that comes up again in the very line the laugh comes on. Any other thing only where it was said that they would do it, or where they laughed about it both times and it is nothing that every house or street has |
| `answer` | A question that names a thing and, in a later clip, something said or seen about it |
| `missing` | One of the ten people seen most, gone from at least three happenings of those they are usually with, and back in a moment worth it: people laugh, something turns or goes wrong, or it is the best of its happening |
| `back` | A line that is said again, or one certain thing: it has a name, a person or an agent who looked noted it as one that comes back, or at both ends it is "my" or "this" one, comes up "again", or is lost, found, given, made or broken. A fence here and a fence there are two of a kind and no link |
| `person` | The same one at least seven days apart, only where somebody named or described them |
| `place` | One spot, by a name of its own or by its looks, at least seven days apart, where something is otherwise: nobody there and then many people, by day and at night, the first day and the last. A kind of place, such as "a cafe", is none |
| `shape`, `movement` | People stand in the same places of the picture, or the camera is led the same way at about the same speed |

Words count by how rare they are in this film. A word that many happenings have makes no link alone, nor do about 3,000 that people say or
write of anything, such as "table", "feel" or "serious". So a sentence of nothing else, like "What are you going to do", joins nothing,
however seldom it stands in the film. How many happenings a rare word may be in hardly grows
with the film: 3 in a small one and 4 in a large one, or 8 where somebody who looked said that the thing may come back. From 80 happenings
on it is the days that count, a single word in both says less, and what the two sentences have in common besides says more. A link whose
own rule gives it less than 0.45 is not told, and of each kind only the best 2 to 8 are kept, no more than two of one thing. So a film of any size has few, and one with nothing to
join has none. Causes and jokes come first, then `missing`, `answer`, `back` and `place`, then the others, and within a kind the surest.

**When something was filmed.** Clips of a camera whose clock lies half a year or more from all others are in doubt (`clocks` says how many). What came first and
how much later is not taken from them, so between them and the others there is no link. Two clips of two cameras in which one line of seven words or
more is heard, or two shorter ones equally far apart, are one moment filmed twice, whatever their clocks say. They are no link either, and `same_moment` names the other clip.

**The last finished set.** No question puts links together. That is done on a thread of its own, and what it made is kept, for each reader
by what is shared with them. An answer comes from the last finished set. Where something of the footage changed since, `made` says so and
of when the set is, and a new one is made in the background, at most one ninth of the time. What a chat that cuts writes changes no link.
A set from before never tells what was held back since: each link names every stretch its words come from, and each is held against the
holds of that moment. What was put right since is left out for agents until the next set. The first set of a film is waited for up to
25 seconds, and then the answer says that it is being put together. What cut0 says of a cut before it is made never waits: before the first
set is there it says that what joins clips was not looked at.

**What it costs.** Measured on made-up footage and a Mac that was busy with other work. For 3,500 clips in 1,000 happenings one set took 4
to 33 seconds on that thread, and the comparison of all 6.1 million pairs of clips 14 to 25 seconds, once. With both, cut0 used between 1.2
and 2 GB of memory. Meanwhile it went on answering: what joins the shots of a page took about 1 ms right after a write, and a read of the
links up to 94 ms, most of it to see which clips are copies. That is known only after the first look at the copies after a start, which
reads what is kept of every clip. It begins by itself 3 seconds after a start and is done in turns with whatever else is asked for: it took 8 seconds of
a very busy Mac, and held cut0 for 81 ms at the longest. Who asks before it is done waits for it, and nobody else does.
A clip is held beside each other clip once, and what was compared stays. It begins when somebody first asks for links and waits in the line
of new footage. What is caught up on for clips from before, such as hours of faces, does not hold it up.

**What it misses.** On a made-up half year of 79 clips all ten planted links came back, and nothing else. The rules were made on that set, and
made narrower twice after the links of a real film were read, most of which did not hold or were worth nothing. With the same ten links among 1,000 clips, whose words come as often as words do
in talk, all ten came back among 24 links, with six of the first ten not planted: words and laughs strewn at random meet by chance. In 3,500 clips there were 24 too, and seven of the ten:
the other three were planted in a way that the rules turn down since. What the links of a real film are worth is for whoever reads them. On two sets
written without sight of the rules two and none of ten came back with their kind, among three and no links. That is the price: few are told, and most that somebody would see are missed. People say a thing in other words the second time, and ordinary code does not
see that "not a single puncture" and a wheel in a ditch are one story.

So where the owner has turned on Describe on This Mac, the model on this Mac is asked about the pairs that have a little in common, words
alone, at most two for each clip, 400 in a film, and none twice. The best hundred come before what is caught up on for clips from before, and take a minute or two. The others
wait until nothing else is to be done. `by_words` in the answer says how many still wait. With a stand-in that is never wrong, eight and six of ten came back, which is the most that
way can give. With the real model, before the rules were made narrower, five of ten of the second set came back, with five of the first ten not planted, in 27 seconds for 36 pairs
(`scripts/links-eval/run.mjs`). On another set written the same way it was seven of ten, where words alone had found four. What it says is marked as a guess by the model, and a thing that it takes for the same one is not held against the rule for one certain thing. Nor was it measured on
real pictures how alike two of them must be to be one place.

## What happens when in a clip

`cut0://seconds/<project>/<clip>?long=3` says which few seconds of a clip one would take for a place so long, each with why, and what
happens in the clip at which second. Nothing of it is a taste: each reason was measured or seen, and says by what or by whom.

**What somebody saw.** Where an agent or the person looked and wrote what happens at which second ([Happenings](happenings.md)), that stands
among what was measured, and a piece that holds that second goes before the others, unless the film has it already. What a cloud model wrote of the
clip stands there with its name and the seconds it gave, which it read off the times of the stills it was shown.

**From what every clip has.** The look of once a second (where people and faces are, how the camera moves), how much each picture
differs from the one before, the loudness every 50 ms, what is heard in each half second, and where somebody speaks, laid side by
side ten times a second. The once a second says what changed, the change from picture to picture or the loudness says when in between.
Such a second is right to about half of one.

**Closer, from having followed the clip.** A new video is followed once behind all other work: the camera's own movement ten times a
second, how much moves besides it and where, and people, faces and the joints of a body five times a second (`clip.follow`; the
layer `follow`). No picture is kept, and it does not say who anybody is. With it, edges are known to about 0.2 s, and it tells apart what the
camera does and what somebody does. It takes about 0.6 s of computing for 10 s of footage. **A clip that came in before keeps what it has
until somebody asks**, `ingest` with `layer: "follow"` and the clips: those of the cut and those that are weighed for it first, then those
with people. The answer to `cut0://seconds` for a clip that was not followed carries that call as `closer`.

**What it is that moves** the measures cannot say. `ingest` with `layer: "vlm"`, `pass: "moment"` and the clips has the model on this Mac
([check your Mac](../how-to/check-your-mac.md)) say it: for each stretch in which something was measured it gets three pictures, as it
begins, where it is strongest and as it ends, and answers in a few words who does what. It is never asked for a second and none is taken from it, since
models of this size are mostly wrong about them. A stretch that was named is not asked about again. The words stand in `cut0://seconds`, are searched with
all other descriptions, and are gone where the stretch is held back.

The words are a help to look, not a fact. In 52 clips of drawn footage it named what they were filmed for in 24. Of 24 stretches held
against their pictures 17 were named rightly and 6 wrongly, so the answer says that about one in four is wrong. Where only the light, the focus or the camera
changes it is told to leave the act empty. A clip of 10 s has about two such stretches. The model takes 3 to 4 s for each, and with the pictures taken behind other
work about 7 s pass: 2 and a half hours of the model for 1,100 clips, and 4 to 5 on a Mac that is busy with other things.

**Which seconds one would take** follows what an editor cuts for: an action whole, from just before it begins until it is over, its
height near the middle; a sentence whole, and no word cut into; a laugh with what it was about; somebody who comes in or goes out; a camera that has settled, or
is led from its start to its end. Against a piece speak a camera that shakes or is still being led at an end, a soft or dark picture, nothing that begins in it. A piece
never runs over a cut inside the clip or into what is held back, and what the film has already comes last.

**Several pieces, and none called the best.** Held against a film that was cut by hand, the first piece was hardly better than a guess, while one of three
was the one that was taken clearly more often than of three spread evenly. So the pieces are chosen together: each lies where most of what is likely is not
covered by the ones before it, `only_here` says what each has that the others have not (what happens in it, else what it has most or least of), and the answer says to look at each. `sure` is how sure the reason is, not the choice.

**Learned from this film.** What is taken of a clip is up to who cuts, and no taste of anybody is in the program. As soon as a film has shots, cut0 looks at what the
seconds that were taken have more of than the rest of their own clips, and orders the pieces by it: people, a camera that stands, a sound, whatever it is in this film. `learned` says so
in words, or that nothing stands apart. It is worked out anew from the shots of the film as it stands, for each film alone, without the clip that is asked about, and for an agent only from
what it may have. `node scripts/seconds-eval/persons.mjs --data <data of made trips>` shows with made-up persons that it helps from about ten shots on,
and that somebody who takes by nothing that is measured is offered no worse pieces than without it.

**How sure** each of these is told means how often such a thing was right to half a second on made clips. Somebody who comes in over an edge of the picture is
told as that; one who is first found in the middle of it is told as `seen from here on`, with little certainty, since they may only not have been found before. That somebody looks at the
camera was so in 96, 61 and 42 of 100 of the seconds it was told for on three made trips, the last one of few clips: look before you rely on it. When the look began was right for 5 of 91, so it is told as what is so from then on.

`node scripts/seconds-eval/run.mjs --film <made film> --data <its data folder>` measures all of this on footage drawn by a program of
which every second is known: how many of the things that happen are found within half a second, how many are told that do not happen, and
how often one of the pieces lies over the true one. Drawn people move plainly before plain places. How a real hand shakes, crowds, leaves and water,
a look that lasts a moment and a face half turned away are not in it, so the numbers are the upper end.

## Moments

A moment is the level below a scene: how it was **before**, what **turns** it, and how it is **after**, each with its seconds, and with it who is in it by how
they look, what somebody does because of it, its kind (joke, daring, tender, wonder, trouble, ritual) and what one has to know first. A stretch in which all
goes on as it began has no moment, however much moves in it. `cut0://turns/<project>` gives them (`?kind=joke&q=boat&asset=<clip>`).
What one has to know first and nobody told is asked of the person ([What only you can tell](happenings.md#what-only-you-can-tell)).

**Asked for, never by itself.** A connected chat may ask once the owner turned on Find Moments for the film (`agent.moments`: Settings, Permissions). `ingest` with `layer: "moments"`, and `assets` for some clips alone, has the model on this Mac look
([check your Mac](../how-to/check-your-mac.md)). It runs when nothing else is to be done, clip by clip, those with a laugh or a bang first, and lets go of the model when something
else comes. `"in_order": true` looks at the clips of `assets` in the order they are given instead. `except` leaves clips out, by their ids, or `"except": "watched"` those an
agent watched ([Watched by an agent](happenings.md#watched-by-an-agent)), also one that is watched after it began. Up to 100 clips asked for by name go before what cut0 still makes up for older clips, which can take hours. `"stop": true` ends it. What was seen stays, and it goes on from there. A stretch that was seen with the same words is never looked at again, also when
the very same file is in another film.

**Where it looks** is measured: around a laugh, a shout or a bang, a sudden movement, somebody who comes or goes, and everything that is said, with three seconds before and
after. There it is shown four pictures a second and, in the same question, the words and sounds heard at them. It names a picture by its number and is never asked for a second. The second of
a turn is that of what was measured in it (`at_by: "measured"`), or else that of the picture. An end that is as the beginning, a turn that was there from the first picture, and one in which nothing was
measured and that is of no kind are not kept.

**Seen in motion** (`src/seen-moving.mjs`) is a clip of which every such stretch was looked at. One in which nothing was measured is told apart from both: nobody looked, and nothing says that it
is needed.

**Who may read it.** What was told with spoken words beside it is as private as they are: an agent that may not have the words gets its seconds and its kind. Nothing of a held part is shown to the model, and what lies over
one that is held later is not told.

**How right it is.** `node scripts/moments-eval/run.mjs --models <data folder>/models` draws clips of which the turn is known and sends them all the way. Of nine planted turns it told eight within half a second, and of the ninth where it began,
two seconds before; what turned was named rightly in the eight. In eleven clips without one it told two, both of somebody who opens their mouth to speak, and both of no kind (`kind: null`). An hour of such footage takes the model about 40 to 55 minutes on an M5 Max that is busy with other things. Drawn clips are plainer than filmed ones, so
these are the upper end: how right it is about filmed clips is not known. It does not see that something said in one clip is answered in another.

## When a word is said

The recogniser of macOS that knows the words best gives only roughly when each is said: it is a tenth or two off, and the
first word of a line takes in the silence before it, often a second of it. The Mac's recogniser of dictation mishears more
of the words and has their times nearly to the hundredth of a second. So cut0 asks both. The words are those of the first; each takes the
time of the same word in the second, and where a pause is right beside it, the word ends and begins where the sound does. Where
two talk at once dictation leaves out whole lines, so a line it did not hear is given to it once more by itself. A word for
which neither of the two has a time is named in the record of the line (`rough`, by its place), and is held to be a tenth
less sure. Nothing leaves the Mac for this, and a stretch you hold back is silent in what both are given.

Without a model of dictation for the language on this Mac (System Settings, Keyboard, Dictation; cut0 installs none), the
sound alone gives the times: a line starts at its first sound and ends at its last, and two words part at the pause nearest
to where the recogniser parts them, or at the quietest moment there. What the times went by is in the run of the clip
(`times`: "dictation and sound" or "sound"). Lines that were written down before cut0 took any time from the sound are
mended when they are read, from the loudness that is kept of the clip. Clips heard before cut0 asked dictation, and their
voices, stay as they are until they are heard again: the layer `sound` of `POST /api/owner/reanalyse`, and when that is done `speech` with `downstream`.

In wind, in traffic or in a hall a pause is not quiet. So the edges are told from the voice alone, which the Mac takes out of
the rest (AUSoundIsolation), and from the sound itself where the voice stands 35 dB or more over what is around it, since
the taken-out voice loses the softest ends of a word. Where that voice alone sounds is kept with the clip, in stretches
(`speech.voice`, private like the words): there somebody speaks, laughs or sings, also where no word was understood.
Each has how many dB the voice stands over the rest there. In a crowd somebody always sounds, so where it is more than 3 dB under
the rest it is taken for the murmur of a crowd, and a cut may go through it. Of 100 cuts at random in a crowd of twelve in which nobody
is near, 10 are then called one through a word or a voice, and 44 without that. It costs some that are true: on made talks that were used to try
it, 3 of 100 in loud wind, 5 in a loud street and 6 among loud people. The numbers below were taken before it.

By this cut0 says that a cut goes through a word (`mid_word_cut`): more than 0.06 s of it on both sides (a tenth
where only the recogniser gives the time), where the sound is cut there and does not come up or go down over a tenth of a
second or more. Where the voice is still for 0.03 s before and after the cut it says nothing, whatever was written down there. Where
it sounds for more than 0.06 s on both sides and no known word begins or ends within 0.1 s, the cut goes through a voice of
which no word was understood, and the finding says that (`voice: true`, with no `word`; `word_in_s` and `word_out_s` are then where
that part of the voice begins and ends). `node scripts/words-eval.mjs` measures it on speech made by the voices of the Mac, with 40 cuts through
words and 40 in the pauses. On three sets of clips, two of which were not used to set it, 109 of 120 cuts through words
were found, and none of 120 in a pause was called one; by the recogniser's own times it was 64, and 97. A clip read before
cut0 took the times from the sound: 98, and none. With dictation and the voice alone, as it is now, on two more sets of 40 that nobody
used: 74 of 80, and none of 80, where the sound alone finds 70.

The cuts of a first cut that cut0 suggests are laid by the same: where the voice is still, and not only where no word is written.
Words that are quoted in a story for `cut0 kit lay` are played from the first sound of their voice to the last, and where somebody
speaks right beside them, understood or not, the list stops short of it. The murmur of a crowd is nobody.

A cut between two words can still take the beginning or the end of a line away ("Run, Ida," gone, "run!" heard). That is
said too (`line_cut` in `cut0://problems`), with the words that are not heard, where the sound tells when they are said, five
letters or more are lost and no other shot of the version has them. It is no fault where it is meant, and it says so.

That is a voice in a quiet room, which is easy. With such voices in echoes that were recorded in real rooms, near and far, and under
wind, traffic, talk and music, soft and loud, none of them used to set anything, the middle word began 0.079 s from the truth by the
way before and 0.037 s now, and of the cuts through words 40 of 100 were found and now 62, with 7 and now 1 of 100 in the
pauses called one. The rest is mostly words the recogniser did not hear at all in loud noise: it loses 46 of 100 there, and
hearing the voice alone as well would bring back one of a hundred.
In two recorded meetings, people in a room who cut each other short, 55 and 47 of 100 cuts through words were found by the way before
and now 83 and 58, and in the pauses 9 and 4 of 100 were called one and now none. When those words were said is known only
roughly, so of their edges this proves nothing.

## Who is speaking

The voices of a clip are told apart and never named: `speaker-1` is the first that is heard in it, and the same number in
another clip is somebody else. Each line of the recogniser is one voice. Two lines are of one voice when what they sound
like, in the sound as it is and in the voice alone, is no farther apart than two halves of one person are on most
recordings; the nearest are put together first, until none are near enough. A "yes" of a fraction of a second is too short
to be a voice of its own and goes with the nearest, and so does who says less than two of a hundred words of a long talk, up to
12 seconds of it: that is mostly somebody who talks elsewhere too, laughing or away from the microphone. Under music, which is another thing at every line, only the voice alone
counts. It is wrong where two talk in one line, and more often the farther the
microphone is away.

One number is seldom two people, and one person often has two numbers in a long talk. In two recorded meetings of four that were not
used to set anything, 91 and 90 of 100 words were of the person their number mostly stood for, by the way before 72 and 60; but the
four had eight numbers in the one and ten in the other.
So two numbers in one clip are not yet two people: what is seen, or what they say, tells that.

## How clear a line is said

Each line has `clear`, in the words of `cut0://speech/<project>`, for lines heard since cut0 measures it:

- `over_db`: how many dB the voice stands over all else that sounds while it speaks, its own echo too. The voice alone, as macOS
  takes it out, is held against the sound as it is, and the pauses beside the line are a second witness: the smaller of
  the two counts. A clean voice near the microphone has 15 or more, one under loud wind or far away in a hall less than 3.
- `alike`: the share of its words that both recognisers of the Mac hear as the same word. A low share is a line that is hard to
  understand.
- `full_ms`: for how long the sound is at the top of what the file can hold, which is how a voice that was too loud sounds torn.

`cut0://speech/<project>?takes=1` gives what is said more than once in the footage, five words or more nearly alike or a whole line of
four, each time as a take with these beside it, and `runs_on` where there is no pause before or after it. `clearest` is the
number, from 0, of the take that is heard clearer than each other one by 6 dB or more, and null where there is none. It says nothing of
how the line is said: that is for ears. In made talks with one line under other noises, the clearer of two was
told right in 88 of 100 pairs, in 96 where the noise differed by 9 dB or more, and in 93 of those 6 dB or more apart by this
measure. Two cameras that hear one sentence are two takes here too; the copy of a clip is not.

A clip with no lines was not always listened to. Every read that gives what is said tells which it is: not read yet, read and nobody
talks, or not readable and why (`src/words-read.mjs`). Two more things are told of the lines there are, and neither listens again:

- `doubtful`, on a line: hardly any speech is heard in the seconds it was written down for, so it may be wind or water. It stands
  after the others. What the recogniser gives outside of the seconds in which a voice was heard is not kept at all.
- `partly`, on a clip: a voice sounds for 2 s or more, and a third of all it sounds, with no word near it, one line is written down twice in a row,
  or the two recognisers agree on less than half of the words. `cut0://speech/<project>?partly=1` lists these clips. A laugh
  is a voice too, so a clip in which people laugh for long is among them. The limits are set by hand and were not measured on footage.

A line is heard clearly when speech is heard under it, both recognisers agree on at least 80 of 100 words, and the voice stands 6 dB or
more over all else. Any other line says why not beside itself, in `unsure`, wherever an agent reads it (`cut0://speech`, `cut0://asset`,
`cut0://range`, a line quoted by `find` and `cut0://footage`, `cut0 kit footage`) and on Footage: `both recognisers agree on 40 of 100
words`, `only 3 dB louder than the noise around it`, that hardly any speech is heard under it, or `not measured` where one of these was not.

Heard clearly does not say that the words are right. Of 36 made-up lines under noise, 21 were heard clearly by this and 3 of them still
had a wrong word, while 12 whose words were right were unsure. The agreement alone let 35 through, 5 of them wrong. `node scripts/moments-eval/lines.mjs` takes in one line clean and the same under
wind, and holds what is told of each against that.

## How well footage is known

That a clip was looked at does not say that anybody knows what happens in it. Its description may come from stills that stand seconds
apart, and its words may be a guess. So cut0 counts these things and never makes one number of them (`src/known.mjs`):

| Mark | A clip has it when | Out of |
|---|---|---|
| Seen in stills | an agent, a person or a model wrote what is in it, from stills | all clips and photos |
| Seen in motion | every place of it where something happens, by what was measured, was looked at with four pictures a second or more. In part does not count, and neither does a clip in which nothing was measured to happen: both are told apart | all clips but photos |
| Heard clearly | every line of it is heard clearly, and probably no line is missing (`partly`). It does not say that the words are right | all lines that were written down, so that one line lost in the wind does not hide nine clear ones. In how many clips they are, and how many nobody listened to yet, stands beside it |
| Watched by an agent | an agent says that it watched it, and how ([`cut0 kit watched`](../reference/cli.md#kit-watched)). It is only there where there is such a clip, and is neither seen in motion, which this Mac does, nor confirmed by a person | all clips and photos |
| Confirmed by a person | the person said what happens in it, or in the whole happening it was part of then. A title alone does not count, and an agent or a model never does | all clips and photos |

An agent gets them in one line wherever it is told how much was searched or described:

```text
Known of 951 clips: seen in stills 950, seen in motion 0, heard clearly 1,240 of 4,330 lines in 853 clips, confirmed by a person 12.
```

A clip with several files counts once, with the best that is known of any of them. A clip that is held back whole is in no count, and
of one held in part only the lines outside of that count. A file that is sound alone is not counted; read by itself it says how clearly its
words are heard. The person has the same counts on Footage, under the field, and those of the clip in hand beside it.

## A quiet voice

Only what is heard as speech is written down. A voice far from the microphone or under wind is often not heard as one, so
each clip is listened to again as loud as somebody near by, and once more with the voice alone, as macOS takes it out of what is
around it. The two can only add: more speech, a laugh, a cough, a sigh. Where there is music nothing is added, as a singer is
no talk. What is written down is still heard in the sound as it is: with the voice alone the recogniser gets more words
wrong, not fewer.

A laugh is found where it is a clear one. In two recorded meetings not used to set anything 47 of 57 laughs of half a second or more were told,
and in two others, where people laugh quietly, 15 of 55. So that no laugh is told does not mean that nobody laughs.

A clip that came in while this Mac named no model of speech, because none was there yet or nobody was logged in, has no words. At
the next start of cut0 where one is there it is heard.

## A voice without what is around it

`cut0 kit helpers voice-clean --in <clip> --out <file> --much 60` writes a copy of a clip with less of what is around the voice in
it. macOS takes the voice out, on this Mac, and `--much` says how much of the rest goes: 0 leaves all of it, 100 leaves the
voice alone. The picture is copied as it is, and the voice stays where it was. The clip itself is never written over: name the one
or the other in the list of the film. It says how much quieter the pauses became, and how much quieter the voice.
`--loudnorm` brings the level to -16 LUFS besides.

How much is for the ear to say. On made voices in real rooms, wind, traffic and talk, none of them used to set anything, 60 puts the
pauses 5 dB further under the voice and leaves the voice as near to what was said as it was; the recogniser loses 50 of 100 words of it,
and 48 of the sound as it came. At 100 the pauses are nearly silent and parts of the voice are gone with the rest: 67 words lost.

## What was put on a clip

Footage that somebody edited before often has things on it: subtitles, a title, a name, a logo in a corner, black bars, or
the picture as a window in a blurred copy of itself. After the shots inside it, each clip is looked at for these, at up to
110 places, two frames at each. The record is `clip.marks`: `text`, `logos` and `pictures` (the bars, with the picture's true
rectangle), each with its place in the frame (0 to 1, from the top left) and the seconds between which it was seen. A thing
may have been there for up to half the step (`every_s`) before and after. What the words say is a record of its own,
`clip.words`, which is private to you until you share it. The words are read by macOS itself, on this Mac.

Words on a sign, a shop or a shirt are not something that was put on. The two are told apart by what moves: words that
were put on stay where they are while the picture under them moves, stand on through a cut, or come and go while all
around them stays; words in the scene go with the camera, or with who wears them, and grow as the camera comes nearer.
Most clips were never edited, so what is not sure is not told as put on. Words count as put on only when

- they are there for about a second, or at three looks; a shorter line only as one of three or more in the very same place,
  one after another, as subtitles are;
- they stand still all the while. What is held, worn or passed moves a little against the frame, and what was put on does
  not; a title that slides or rolls may be missed for it;
- the picture goes on right around them when the camera moves. Words on a phone in the hand, a watch or a car's panel stay too, but so does the
  thing they are on;
- they are not cut off by the edge of the frame, and are no number of a few digits, as a clock or a speed is;
- no words of the scene are right beside them that stay beside them: those are on the same thing.

Where nothing moves and nothing comes or goes it cannot be told, and that is what is said (`not told`). A logo is told only
where it stays through a camera that moves or through three cuts, and nothing ever passes before it. Bars are told of a shot when they come in pairs, as wide at one
side as at the other, and end in a straight line; never of a dark shot. A window is told only where the frame around it is
blurred and not black.

None of this is a fault. It is told with the clip in the Library and in `cut0://asset/<id>`, and an agent that uses such a
clip hears of it once as it saves the cut. It runs behind the look for the shots, and of clips that came in before, those
that play in a cut come first.

`node scripts/marks-eval.mjs` measures it on clips drawn by a program (`test/marked-clips-made.mjs`), of which every word,
logo and bar is known. On 140 clips that were not used to set it (`--from 500 --rounds 4`) 166 of 172 words were told
right, as put on or as in the scene; four, each there for less than a look, were not read, one title that slides in was not told,
and one subtitle was taken for a part of the scene. 10 of 12 logos were found and none was told that is none, and all 24
pictures inside bars or a blurred frame had the right rectangle. `node scripts/filmed-eval.mjs` measures the other side, on
clips as a camera writes them (`test/filmed-clips-made.mjs`). Of 56 that were not used to set it (`--from 200 --rounds 4`) no
words, logo or bars were told, and of two another shot. These are drawn places, seen by drawn cameras: of filmed footage it says
less. A clip of 10 seconds in full HD takes about 4 seconds, one of a minute in 4K about 23, and one that its camera wrote a
twentieth of a second.

## Somebody asks that it stays out

Now and then somebody says it on camera: do not put this in the video, stop filming, delete that, keep this between us.
cut0 looks for such sentences in what was written down of each clip, in English, German, French, Spanish, Italian,
Portuguese, Japanese, Korean and Chinese, on this Mac and with nothing sent anywhere. It leaves nothing out by itself.
It tells the agent that somebody asks for it and at which seconds, and to ask you first: before it uses the clip, with every
version that has the clip, and at a preview and a send. The agent passes your answer on, and then it is not asked again
([how](../how-to/notes-from-chat.md#when-somebody-in-a-clip-asks-to-stay-out)).

In a hall, in wind or in a crowd the recogniser gets such a sentence wrong. So for this alone what it understands of the voice without what is
around it is read as well (`speech.also`, private like the words; no search and no line of the clip has it, only the `words` of such a
sentence), and "fill me" or "feel me" is taken for the "film me" it sounds like. The recogniser has up to four other guesses for every few words.
Where a sentence is a request only with one or two of those, the agent is told that somebody may ask for it (`perhaps: true`), and that it
is not understood for certain. It asks you all the same.

It goes by the words of one sentence, so it misses a hint ("you never saw this") and what the recogniser hears wrongly. Of
111 such sentences written after the rules, 81 were found at the first try, and 105 after the rules were widened. None of
the 166 harmless ones written with them ("do not put it in the water", "do not forget the video", "don't stop filming")
was taken for one. All were made up (`test/asks-out-sentences.mjs`): of real talk it says less.

Out loud it is harder. Six talks nobody used to set anything were said by made voices and put into a far room, wind, a crowd, a street,
music and a cheap microphone: of 126 times somebody asked, cut0 told 47 by the way before and 56 now, with 210 harmless sentences between
them and 2 wrong tellings both times. In the quiet it told 14 of 18, in the far room 4 of 18. So where nothing is told, nobody may
rely on it that nobody asked.

## What stays out of a film

Of a film there are soon clips that must not be in it, and some that you want to be asked about first: somebody is asleep, a letter can be
read, two people do not know that they were filmed. A chat that knows of them hands them over once, as a list, with
[`cut0 kit keep-out`](../reference/cli.md#kit-keep-out): which clip or which seconds of it, `never` or `ask first`, and why
(`src/keep-out.mjs`).

- What is never to be used is offered to no agent of this film any more. No search, no moment, no page of stills and no list of clips has it, no
  picture of it is given, no first cut and no proposal takes it, and no shot is laid of it. The answer says how much is left out.
- An agent that asks for such a clip by itself is told that it stays out and why, before all else (`keep_out`), and so is whoever reads an
  answer that names it.
- What you are to be asked about first is offered, with `ask_first` and the reason beside it. It is said again once a shot of it is laid, and at a
  preview and a send.
- A cut that has something of either is not stopped. It is said with the time in the film, and a version that is checked says it too: what is never to be used is a
  fault, and the other something to know.
- A clip that is there in several files stays out in all of them, by the same seconds.
- No still of what is never to be used goes to a model in the cloud, and the model on this Mac does not look at it in motion.

It is no hold. What you hold back is hidden from every agent in every film, and only you let it go. This list is what an agent wrote down of
what you said, for one film. You find and see all of it as before, and the list is put right by handing it over again. Where you
hold something back as well, no agent is told that it stood on the list.

## Places by name

A name you gave to a spot on the map counts for every film. The places of one film have names as well: a house, a room, a beach. A chat hands them
over once, as a list of which clip was filmed where, with [`cut0 kit places`](../reference/cli.md#kit-places) (`src/places-named.mjs`).

- A search takes such a name as one thing and not as its words: "a boat at Salt House" looks for a boat, and only in what was filmed at Salt House. It
  goes by each name the place has, whole, so that a white house is no Salt House.
- A name can be a word of anything, such as kitchen or dock. Then a clip that nobody named is found as well where a kitchen is seen in it or written of
  it, and counts for less than one that was named. A name with a word in it that says nothing by itself, such as the back room or pier 39, is that place
  alone.
- What somebody wrote who looked counts as well, where the name stands in it: a moment that an agent wrote down, and what a happening was called. The answer
  then says `as was written of it`.
- A clip nobody named may still be there. One that was filmed in one go with one that is there comes under `near`, and says both: with what
  it was filmed, and that nobody says it of this one. Of all others cut0 says that nobody wrote where they are, and never that they are elsewhere.
  That a clip is the next one in time says nothing here: it may be from hours later.

What your camera wrote down about where it stood is not used for this. It is yours alone, and no agent is told of it.

## Pictures that look made

Two things that whoever works on a film for long no longer sees, and that a measure says at once.

**A clip that was pulled wide or pressed together.** In a film that was put together elsewhere a clip can stand there wider for its height than it was filmed, most often one
that stands on end and fills a wide picture. When the list of such a film is handed over
([`cut0 kit used`](../reference/list-of-shots.md)), up to three moments of each piece are held against the same seconds of its clip (`src/picture-width.mjs`): where the crop lies is looked for, and its four
sides are moved until the two are most alike, so the width is measured. It is told where the moments agree on another width, with the time in the film and about how many
times. A crop, a punch in, a grade, another speed and bars at the sides are no such thing, and neither is a clip that was turned by up to 15 degrees so that its horizon lies level. A piece that is less than an eighth too wide or too narrow is not told. Where the picture is too dark, covered or changed
too much to hold it against the clip, nothing is claimed, and the answer says how many pieces that are. What was found stays beside the list of the cut, and `cut0://problems/<film>/<cut>` has it as
`picture_width`. Cuts that cut0 makes itself keep the shape of every clip.

**A picture that was built, beside real ones of the same thing.** [`cut0 kit compare`](../reference/cli.md#kit-compare) measures both alike (`src/picture-against.mjs`): how saturated each colour is, and how
dark the darkest and how light the brightest tenth of the picture is. It says what lies outside of all the real ones, and how far: greens at 54 of 100 where four photos have 15 to 29. It is a measure of these two
things and no verdict. What lies among the real ones in both can still look made, by leaves that are all alike or an empty room.

## Previews

Previews are short MP4 clips for the owner, made with ffmpeg on demand from the files cut0 serves
(the proxies, or a source a browser plays as it is), at most 640 px and 30 frames a second. There
are four recipes:

- **range**: a range of an asset, of a Final Cut sequence as one read of the library places it, of
  an export, or of a version of a scene (a branch's ranges in order, or a decision option's branch
  or media in order, a range of a Final Cut sequence among them as the newest read places it), with a
  song under it when the request names one (`song: {asset, in, at}`);
- **change**: before and after of a change (an observed step between two reads, or two ranges),
  joined by half a second of black;
- **pair**: two ranges side by side, with the sound of one;
- **grid**: 2 to 4 options of the same moment played together, two side by side, three or four in
  a 2x2 grid, with the sound of one cell or none.

A grid is one file on one clock, so its cells cannot drift apart: every cell starts on the first
frame, and a cut in any cell lands within half a frame of its time. The grid plays at the highest
frame rate among its cells (at most 30), and a cell made at another rate, above 30 too, says so. It
lasts as long as its longest cell; a shorter one holds its last frame, and the preview says when
each ends. Each cell's place in the frame comes with its parts, so the board can label it.

The sides of a pair and the cells of a grid share one box: the shape most of them have (the widest
on a tie), at most 640 px on its longer edge; a cell of another shape fits inside it with black
around. So a pair is at most 1280 px wide, and a grid at most 1280 by 1280. A grid is heard from
the first cell with sound unless another, or none, is asked for, and the preview says when the
cell heard is silent.

Each part lists the beats, downbeats and music marks of the songs heard in it, on the preview's
clock, so a cut can be placed on them; a downbeat is a guess at the bar, to check first.

A teaching clip (`loop`) plays in 3 to 10 s and starts and ends on a cut, so it repeats cleanly,
with fades at the ends only when asked. An A and B choice names the technique each side shows
(`labels`), played one after the other or side by side.

A sequence is played from the connector's placements: cuts, order, trims, lanes (the highest is
seen, every lane is heard), gaps, J and L cuts (split edits inside a clip, read from its expanded
audio, and those made with detached or connected audio), constant volume, and audio fade handles.
Every preview lists what it does not show: effects, titles, generators, transitions (played as
cuts), speed changes, compound clips, missing files and held media (black and silent, and a hold
added later is never served from an older file).

Agents call `preview` and get the id, the parts and those lines, never the clip. A `board_post` can
carry it as media by its id; a preview not made yet is made once the post is kept, as the posting
lane's. Previews are made one at a time; at most 2 of one lane and 6 of the agents in all wait to be
made, and one more is refused with 429 until one of them is made. The owner's own, up to 6, wait
apart from those; past them the board is told to try again in a few seconds. Files are cached by
what they show, each kept under a size cap (32 MiB), and past the cache cap (1 GiB) the least
recently watched are evicted. Previews that show the same share one file, so a file names no
preview and no label. No metadata of the sources, such as camera or place, is copied into a preview.
