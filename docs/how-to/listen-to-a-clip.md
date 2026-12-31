# Listen to a clip

An agent can measure the sound of a video while it plays on this Mac, with nothing downloaded:
when the music enters, how fast it rises, how far under the voices it sits, and loudness over time
for the mix, speech, music and effects. Only numbers are kept. The sound itself is never written
to disk or sent anywhere.

## Set up once

1. Use macOS 14.2 or later: listening uses Core Audio process taps.
2. Only to tell music, voices and effects apart: without it cut0 measures how loud the whole sound is. Put the separation model in a folder of its own, laid out as `.venv/bin/python` (a Python with
   PyTorch, torchaudio and NumPy), `code/` (the Bandit-v2 code) and
   `weights/checkpoint-multi.ckpt` (its weights). Start cut0 with it:

   ```sh
   cut0 serve --separate <folder>
   ```

3. Allow System Audio Recording. The first listen makes macOS ask for it, for the app that started
   cut0 (Terminal, for `cut0 serve` started there). If the prompt was missed or denied: System
   Settings > Privacy & Security > Screen & System Audio Recording, under "System Audio Recording
   Only", turn on that app.

`cut0 listen-check --app <bundle id> --seconds 5` taps an app that is playing and prints the level
it heard, or the permission line when macOS gives silence. It never taps Final Cut Pro or a call or
meeting app.

## How a listen goes

1. An agent calls `listen` with a page and a length, for example
   `{"project": "film", "url": "https://...", "start_s": 0, "seconds": 90, "label": "the bus stop scene"}`.
   It gets `{"id": "listen-3", "status": "waiting"}`. An agent names only the page and the
   length: it cannot choose the player, a browser or an app. cut0 refuses, before asking you, a
   page that is not on the public web (see [Pages cut0 opens](../reference/listen.md#pages-cut0-opens)).
2. The request waits for you. Its `consent` line names the page (its host first, then the full
   address), the length and what will play it. Nothing plays until you say yes (`listen_go`, or
   `POST /api/owner/listen/go`), and a request you do not answer in 10 minutes expires.
   Where a chat looks for a song, one yes can do for the whole film: turn on **Listen to Songs** (Settings, Permissions). It covers
   [sites that songs are on](../reference/listen.md#request), and any other page still asks you.
3. cut0 opens its own player, a small window in a corner of the screen titled "cut0 is listening".
   The window takes no focus and no clicks. It keeps no cookies and nothing of any browser, and
   presses nothing in the page. It is its own process, so cut0 hears that page alone. cut0 taps
   it, muted, before the page loads, and closes it before the tap ends, so nothing is heard aloud
   and nothing plays on. The live stream shows "Listening to ... for 90 s".
4. Where the page does not play in the player, cut0 tries a headless Google Chrome of its own,
   the same way, with a new throwaway profile removed afterwards: it waits out an ad (or presses
   the player's own skip button when it offers one) and seeks to the start.
5. When it ends, the numbers are kept as two observations, `listen.music` and `listen.loudness`,
   and the agent reads them with `listen {"id": "listen-3"}`.

You can stop a running listen, or say no to a waiting one (`POST /api/owner/listen/stop`); nothing
is kept then. A stop takes effect within 2 s. The player and cut0's Chrome end with the daemon,
whether it stops or crashes, and at their own time limit in any case.

## When a page plays in neither

Some sites stop playback in a player or browser they do not serve, with the player's own error,
or never start the video there. cut0 never signs in, accepts terms, changes how it presents
itself or works around a bot check: it says what stopped it. If the page played in neither of
cut0's own, cut0 itself asks you, as a new listen, whether to play it in your default browser,
which it names. An agent cannot ask for this. You can also choose it yourself with
`cut0 listen-check --url <page> --browser default` (or the bundle id of another browser on cut0's
list, such as `com.apple.Safari`, so a browser you are not using is the one heard). listen-check
is your own command, so it asks for no yes; anything that can run commands as you can run it.

Once you say yes, cut0 opens the page in that browser (for YouTube, at the start time) and taps it
by its bundle id for the length asked. That browser is muted while it is tapped. cut0 then
measures whatever that browser plays in that time: it cannot tell an ad from the video there.
Sound from its other tabs would be heard too, so cut0 refuses while that browser is already making
sound: pause it, then try again.

cut0 never clicks or types in your browser. If the page does not start playing within 20 s (a
browser may hold back sound on a page opened from outside until someone presses play), cut0 says
so and keeps nothing. If the page stops sending sound before the end, the listen still ends on the
clock and its line says how many seconds at the end were silence; cut0 cannot see why a player
stopped (a pause, a stall, an ad waiting for a click), as it does not look at the page in this
mode.

cut0 cannot stop a page in your browser. After the stretch the page plays on, and the site may
start the next video. So cut0 keeps that browser muted while it still makes sound, for up to
60 s; the result says how long, and whether sound was still running when cut0 let go (then it
plays on aloud). A stop during that time lets go within 2 s, and the page plays on aloud. The tab
stays open for you to close. The consent line says all of this before you say yes.

## What it cannot do

- A browser plays sound from helper processes. Safari's come from WebKit processes started by
  macOS, not by Safari, and other apps have their own; cut0 counts a helper for a browser only when
  macOS holds that browser responsible for it. On a Mac that does not say, cut0 refuses to listen
  to a browser by name rather than hear the wrong app.
- The split into speech, music and effects is a model's estimate. It measures entry, rise and level
  well when the voices are plain speech. It labels singing, laughter, loud crowds and voices over
  loud music as music, and a quiet music bed 20 dB under the voices can read up to about a second
  late and a couple of dB off.
- In cut0's player and cut0's Chrome, a pause, an ad, the end of the video or a stall ends the
  listen, and it fails rather than measure what played. In your own browser cut0 cannot see the
  page: a paused or buffering player sends no sound, and the listen measures that time as
  silence and says how long it was.
