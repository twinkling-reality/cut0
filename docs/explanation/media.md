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
   - sound events (SoundAnalysis, also exposed as merged `[from_s, to_s]` measured facts under unified range fact search);
   - speech to text (SpeechTranscriber), only where speech was heard, with word-level `[in_s, out_s, word]` timings and local unnamed acoustic speaker turns (`speaker-1`, `speaker-2`, ..., `speech.turn`, zero cloud, zero names, strict hold muting), searchable catalogue-wide via `/api/board/speech` and `cut0://speech/<project>`;
   - Vision labels once a second, read from the proxy for sources above 2560 px;
   - Vision feature prints for frame lookup;
   - the shape of each song (sound files): tempo, beats, sections, stops, lifts and drops (see
     [Music](#music));
   - moments: each asset cut where speech, sound, loudness or motion changes.
3. **File details**: what each file says about itself, such as the camera's make and model, when it
   was taken, and where. The place is class N: only the owner's own views show it. When a camera
   writes no make tag, DJI cameras are named from their encoder tag and stream handlers.

Only sound streams ffmpeg can decode are mapped, and the largest decodable video stream is the
picture. A video whose sound cannot be decoded still gets a picture-only proxy and poster, with
`sound_status` `"no decoder"`, while its sound and loudness jobs are skipped. File details jobs are
queued only for local, unheld media files. Folders of derived files (frames, thumbnails, proxies,
render files) are skipped, and so is any folder an ingest names in `skip`.

## Scheduling

Jobs are scheduled by resource: so many encodes, decodes, CPU and GPU jobs at once as the Mac's cores and
memory carry, niced, plus light jobs (file details, library reads) that need not wait for the proxies.
Each then asks the gate that all heavy work on this Mac goes through: previews, exports, finished films and
what agents run with `cut0 run` ask it too, so together they keep to the jobs at once, the memory and the
time [you allow](../how-to/limit-heavy-work.md). Nothing new starts while the load is high or less memory is
free than you keep. A job over a limit is stopped with every program it started. Every proxy comes before any analysis. Proxies run at
utility QoS and the analysis at background QoS; the first look at new footage, and the one that makes its
pictures searchable, are only niced, as a busy Mac gives either QoS few cores even while others are free. The
job picker reads an index, not the whole queue.

Over the load limit what you wait for after adding footage still starts, while under 90 percent of the cores'
time was in use over the last seconds: its clips are found, the small copies made and the frames looked at,
two at a time, and then its pictures are made searchable, one clip at a time. The other steps wait for the
load, and so does all that is caught up on for footage from before. The load counts every thread that waits
for something, and can stand far over the number of cores while many of them are free. The memory is looked
at first and can always say no. A limit given with `--load-limit` holds all of this back too.

Where the SigLIP 2 files are in the data folder, each clip and photo is made searchable by what is in
the picture (`visual-embed`) once its frames have been looked at. The ones that came in before are
queued at the next start, behind everything else: one at a time, and only while no other job is queued or
running and no preview you asked for waits. Of all that waits there, whatever it is, the quick ones go
first, then the shorter clips, and of two that are alike the newer one. A folder counts as read in
without it.

A clip is looked at in lots of 4 to 32 frames, each of about half a minute at the pace of the one
before, and each lot is kept. Between two lots the job stops, and goes on from there later, when the Mac
is short of memory or, for clips from before, when newer work waits. A step that ran out of time, as on
a Mac that is very busy, is tried again by itself up to three times before it counts as failed.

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

## Media views

A project's media comes with facets by day, device, place, kind, held state, use in the film,
sequence and observation type, each also a filter. One asset's whole record comes in one call: its
details, observations, claims, the owner's words, steps, links, posts, timeline uses and jobs.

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
