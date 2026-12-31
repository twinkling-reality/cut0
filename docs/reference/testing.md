# Testing

```sh
npm test
```

That is `node scripts/test-all.mjs`. It runs every `test/*.test.mjs` file with Node's test runner, each in a
process of its own, several side by side and the longest first, inside the limits of this Mac that heavy
work has. The tests that measure how long something takes run by themselves at the end. It says first whether
all is clean, then what failed, what was cut off, what ended before its report did, and what was skipped and why,
and it ends with 1 unless everything ran and passed.

| Say | To run |
| --- | --- |
| `node scripts/test-all.mjs chats 'canvas*'` | These files. |
| `node scripts/test-all.mjs --near changed` | At most 40 files, those nearest to what changed: what is not committed, and what was committed on this branch and is on no other. `--since <ref>` measures it from there. |
| `node scripts/test-all.mjs --near src/explain.mjs` | Those nearest to these files. `--far` adds every test that reaches them on its way, which is most: nearly every test starts a cut0. |
| `node scripts/test-all.mjs --again` | Those that were not clean the last time in this folder. |
| `--list` with any of these | Nothing: it says what would run. |
| `--parts <n>` | How many run side by side. Without it: three quarters of the cores, at most one for every 4 GB of memory, and 3 inside `cut0 run`. |

A test that has to run by itself says so in a comment line: `// test-all: alone`, or `// test-all: many programs`
where it starts more programs at once than one job of this Mac may.

The tests make their own media with ffmpeg (test patterns and tones) in a temporary folder and run the daemon
on a free port, with its keys beside its temporary data folder. The Swift extractor is built once
for the whole run.

The music tests make songs from sine tones and seeded noise, with known beats, downbeats, sections
and stops (`src/music-eval.mjs`). No real audio is used. The cutting of songs is tested on songs composed for it, of which
every bar, chord and sung word is known (`src/song-cut-songs.mjs`), and measured by a program that listens to the result
(`node scripts/song-cut-eval.mjs`, in the [command line reference](cli.md)).

The tests of the shots inside a clip draw their clips with a program of their own (`test/cut-clips-made.mjs`):
places, people, a camera that stands, pans, shakes or whips round, light that flashes or strobes, and cuts,
dissolves and fades known to the frame. `node scripts/shots-eval.mjs` reads forty kinds of them for as many
rounds as you ask for and prints what was right, missed and wrong. Those of what was put on a clip draw words, a
logo and bars over them (`test/marked-clips-made.mjs`, with this Mac's own fonts), and signs and shirts into them;
`node scripts/marks-eval.mjs` measures how often the two are told apart. And since most clips come straight from a camera,
`test/filmed-clips-made.mjs` draws those that look edited and are not: small print in the hand, a watch, a car's panel, a hand
before the lens, quick turns of the head with frames missing. `node scripts/filmed-eval.mjs` counts what is told of them, all
of it false.

`node scripts/inside-eval.mjs sound` and `pictures` count how well cut0 finds the clips a rendered piece was made of
([what it finds inside](../how-to/work-folders.md#what-cut0-finds-inside-by-itself)). Its clips and its renders are drawn and composed, and
among them are near misses: a clip that is not there, another take from the same spot, the same words said again,
another microphone, the song of the film out of a speaker. Last counted:

| Renders | Seconds inside | Found, sure | Said to be unsure | Sure and wrong |
| --- | --- | --- | --- | --- |
| 76 sounds: other gain, equalizer, compressor, noise taken away, a song 12 dB under to as loud, joined, speed 0.8 to 1.25 with and without its pitch, two voices at once, near misses | 225.2 | 224.5 | 0, and 11.7 of another microphone | 0.8, all at joins |
| 83 pictures: graded, cropped, pushed in on, upright, words and bars over them, speed 0.5 to 1.5, joined, dissolved, near misses | 145.5 | 122.8 | 9.8, and 13.8 at a wrong time or of another take | 2.9: 2.0 in one nearly still clip, the right one, its ends 0.1 s off, the rest at their ends |

No near miss was called sure. What is missed most is a slow push in, half of which stays unsure.

A sound is looked for in each made piece and not in the finished movie. In a made-up film of 4 minutes, with 12 lines of 3 s laid 12 dB over a
song, each piece alone gave 35.9 of 36 s and nothing wrong. The movie as one sound gave 6.7 s that were sure and 31.8 s that were
wrong, and a plain correlation of each clip with it found all 12 clips and 37 others above 0.25.

Listening is tested with a stand-in capture tool and a stand-in separation model
(`test/fixtures/stub-capture.mjs`, `test/fixtures/stub-separate.mjs`) that speak the real tools'
protocols, so the suite taps nothing, needs no permission and loads no model. The separation model
itself is never run by the suite.

`cut0 doctor` is tested with stand-in answers for the programs it asks and folders made for the
test, so each need is tested there and not there with nothing removed from the Mac. A few of its
tests run the real command, which only looks.

`cut0 service` is tested with an agents folder made for the test and a stand-in for launchd
(`test/fixtures/stub-launchd.mjs`) that starts what the agent file names, with nothing of the
shell's environment, and starts it again when and as often as launchd.plist(5) says. No test writes
`~/Library/LaunchAgents` or runs `launchctl`. The tests that start cut0s beside each other
(`test/service-made.mjs`) run a copy of this clone in which the default port is another one, so
nothing they leave out can reach a cut0 that is in use.

Runs are tested with a stub agent (`test/fixtures/stub-agent.mjs`) that takes the CLI's flags,
replays recorded stream-json and makes its tool calls against the door for real, so no test calls
a model.

What a chat shows is tested against a small host that keeps to the MCP Apps specification and lets
nothing past that it does not allow (`test/chat-host.mjs`), on a film drawn in code
(`test/chat-made.mjs`). No test talks to a real chat. To try it in one by hand, `node test/chat-try.mjs`
starts a cut0 of its own with that film, with its own port, data and keys, and prints how to connect a
chat to it and how to take it out again.

## Opt-in tests

| Variable | Effect |
| --- | --- |
| `CUT0_TEST_SPEECH=1` | Also runs speech to text on a sentence made with `say`. |
| `CUT0_FCPXML_DTD=/path/to/FCPXMLv1_14.dtd` | Validates every export against Apple's DTD with `xmllint`. |
| `CUT0_TEST_SIGLIP=<folder>` | Also searches two made-up clips by what is seen in them, with the SigLIP 2 models in that folder (`tokenizer.model` and `onnx/`). |
| `CUT0_CHROME=<binary>` | The Chrome binary for the tests in a real browser. |
| `CUT0_TEST_CHROME=0` | Skips those tests. |
| `CUT0_TEST_LISTEN=1` | Taps a real `afplay` the test starts itself, by pid, playing a short tone at -20 dBFS: the level, the timing of tone bursts, the mute read back, the silence path and the hold. Other tests put cut0's player window on screen for a few seconds and start cut0's headless Chrome (when Google Chrome is installed), each on a tone page the test serves on 127.0.0.1, which they allow for that host and port alone with an option only they pass (`testHost` in `listen()`, `--test-host` for the player); they check that nothing the page sends reaches this Mac, and kill the guard and Chrome mid-listen. A stand-in daemon in a process group of its own gets SIGHUP and SIGINT to its group, SIGKILL of its group, and SIGKILL with the guard at the same instant, in each engine: nothing of the engine may be left, a muted tap of anything left would hear it, and on SIGHUP and SIGINT the tap may end only after the sound. One page tries every network API from every kind of frame and worker in each engine, with a UDP and a TCP logger on 127.0.0.1 and `::1` and macOS's per-socket counts (`nettop`, read through `cut0-listen family --pid`) for the engine's processes: no logger may get a packet, no process may send a UDP byte, and every TCP connection must be to cut0's proxy. cut0's Chrome is also left idle for 60 s after a local page: nothing it tries by itself may be a host the proxy would connect to, and the test prints what it tried. No test plays a public page or uses the owner's browser. Every tone ends, or its player is ended, while it is still tapped, so nothing is heard. macOS asks once for System Audio Recording for the app that runs the tests. |

The tests in Chrome (passkeys, and the board's canvas) run when Google Chrome is installed. `test/cdp.mjs` starts Chrome headless with
a throwaway profile and a mock keychain, and gives every tab Chrome's virtual authenticator before
it loads a page, so no real passkey, Touch ID or keychain item is used.

The canvas tests answer the story read, its media and the owner's acts from a synthetic fixture
(pictures and tones made by ffmpeg), and take their session and live stream from a real daemon.

## Chrome cannot connect outside this Mac

Chrome's proxy is a listener on 127.0.0.1 that records the host Chrome asked for and closes the
connection; it never connects anywhere. Host resolver rules resolve no name but localhost, so no
lookup leaves the Mac. QUIC is off, WebRTC sends no UDP outside the proxy, and its mDNS responder
is off. Loopback addresses bypass the proxy, so pages on 127.0.0.1, localhost and [::1] load
directly. Chrome's own background requests are switched off: component and variations updates,
sign-in account checks, Safe Browsing keys, optimization hints, network time, translate, AI Mode
eligibility, Cast discovery, crash reports and pings.

`test/chrome-offline.test.mjs` proves it on every run. Left idle for 30 s, Chrome asks the proxy for
nothing. A page that asks for 192.0.2.1 (a TEST-NET address, never routed) and a name under
`.invalid` by fetch, image, WebSocket, WebRTC and navigation fails every time, and those two hosts
are the only ones that reach the proxy. Pages on 127.0.0.1, localhost and [::1] still load, and
their WebSocket opens. All the while, lsof finds no socket of that Chrome's processes to anything but
127.0.0.1 or ::1, and none on the mDNS port. The passkey test also checks that the proxy saw nothing.

The tests check that exports validate against the DTD, with `xmllint --nonet`, so no DTD or entity
is fetched over the network. They do not import an export into Final Cut Pro.

## Real-size benchmark

```sh
node scripts/bench-realsize.mjs [--json] [--quick] [--only <section,...>] [--port <n>] [--dir <path>] [--keep]
```

`scripts/bench-realsize.mjs` runs a repeatable offline benchmark against synthetic databases,
synthetic Final Cut libraries, synthetic ffmpeg media, and `test/fixtures/stub-agent.mjs`. It uses
no real footage, makes no network or model calls, binds strictly to `127.0.0.1` (default port `0`),
and deletes its temporary workspace when finished unless `--keep` is passed.

The script measures six dimensions (selectable with `--only`):

| Section | What it measures |
| --- | --- |
| `startup` | Cold fast-path open on a 250,000-event log (median of 3 runs, target under 250 ms), `--verify-full` cold open, tampered-view detection and repair, post-repair fast path, and middle-event chain-tamper refusal. |
| `fcp` | Synthetic 1,000-media, 20-project, 300 s `.fcpbundle` with compound and multicam clips: `copyLibrary`, `readLibrary`, `importFcp`, `GET /api/board/film`, `POST /api/board/stills` batch (cold and warm), and `GET /api/board/scene` range expansion. |
| `reads` | Cold and 5-run warm medians (target under 30 ms each; `story`, `state`, `state?project`, `POST /api/tools/brief`, and `cut0://md/<project>/brief` under 5 ms warm; `explain`, `facts`, `speech`, and `notes` under 10 ms warm) across 60 scenes, 250,000 events, and 5,000 standing noes for `story`, `state`, `state?project`, `film`, `compare`, `continuity`, `media`, `moments`, `resolve`, `find`, `references`, `critic`, `faces`, `explain`, `facts`, `speech`, `notes`, `POST /api/tools/brief`, and `cut0://md/<project>/brief`, with Class P, hold, and bound-token checks. |
| `rulings` | Cold and warm `rulings.broken()` export checks and `POST /api/tools/relay` precedent guard latency across 5,000 standing noes, including rollback-safe refusal of a relayed reversal. |
| `held_mute` | 64 disjoint held ranges on a stereo 48 kHz WAV through `makeProxy()`, reporting wall time, realtime multiplier, per-10-minute rate, and sample-level verification that held ranges stay below `0.005` amplitude. |
| `unattended` | End-to-end 4-scene unattended batch with `stub-agent.mjs`: 2-version prerender with blind-audition hiding, transient 529 backoff and retry, standing-no blocker parking, mid-batch daemon stop and restart recovery with zero duplicate exports, keep-awake acquire and release, morning digest read latency, and clean `verifyChain()` and `rebuildViews()`. |

Pass `--quick` for a scaled-down smoke run (covered by `test/bench-realsize.test.mjs`), or `--json`
for machine-readable output on stdout.

## The first answers after a start

```sh
node scripts/bench-start.mjs --dir <folder> --make
node scripts/bench-start.mjs --dir <folder> [--only nothing,find,later,page,questions,links]
```

`--make` makes a film of 3,546 clips and 1.3 million events in that folder, with nothing filmed in it, which
takes some minutes and about 1.5 GB. Without it cut0 is started anew for each line, through the real daemon,
and the table says how long the answer took, how much of it the thread worked (which says more on a busy
Mac than the clock), and the longest stretches in which nobody else was answered.
