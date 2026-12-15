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
   - sound events (SoundAnalysis);
   - speech to text (SpeechTranscriber), only where speech was heard;
   - Vision labels once a second, read from the proxy for sources above 2560 px;
   - Vision feature prints for frame lookup;
   - moments: each asset cut where speech, sound, loudness or motion changes.
3. **File details**: what each file says about itself, such as the camera's make and model, when it
   was taken, and where. The place is class N: only the owner's own views show it. When a camera
   writes no make tag, DJI cameras are named from their encoder tag and stream handlers.

Only decodable sound streams are mapped, and the largest decodable video stream is the picture.
Folders of derived files (frames, thumbnails, proxies, render files) are skipped, and so is any
folder an ingest names in `skip`.

## Scheduling

Jobs are scheduled by resource. At most one encode, one decode and one CPU job run at once, niced,
plus one light job (file details, library reads) that need not wait for the proxies. Every proxy
comes before any analysis. Jobs pause while the load or memory pressure is high. Proxies run at
utility QoS and the analysis at background QoS. The job picker reads an index, not the whole
queue.

## Search

The owner's search matches words, and other phrasings of the same question, by stem in speech
lines, sound events and Vision labels at their own times, moments, the owner's words, claims and
notes. Answers are moments (asset, time range, kind, and the text with the matched words as
offsets), grouped per asset with a count, and paged. They rank by the words matched, then the
owner's words and notes, speech, moments and claims, Vision labels, and sound events. Unsure sound
events are left out, and so are held media and held ranges.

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
  an export, or of a version of a part (a branch's ranges in order, or a decision option's branch
  or media in order, a range of a Final Cut sequence among them as the newest read places it);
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
