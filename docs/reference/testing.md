# Testing

```sh
npm test
```

The suite runs every `test/*.test.mjs` file with Node's test runner, one file at a time. The tests
make their own media with ffmpeg (test patterns and tones) in a temporary folder and run the daemon
on a free port, with its keys beside its temporary data folder. The Swift extractor is built once
for the whole run.

The music tests make songs from sine tones and seeded noise, with known beats, downbeats, sections
and stops (`src/music-eval.mjs`). No real audio is used.

Listening is tested with a stand-in capture tool and a stand-in separation model
(`test/fixtures/stub-capture.mjs`, `test/fixtures/stub-separate.mjs`) that speak the real tools'
protocols, so the suite taps nothing, needs no permission and loads no model. The separation model
itself is never run by the suite.

Runs are tested with a stub agent (`test/fixtures/stub-agent.mjs`) that takes the CLI's flags,
replays recorded stream-json and makes its tool calls against the door for real, so no test calls
a model.

## Opt-in tests

| Variable | Effect |
| --- | --- |
| `CUT0_TEST_SPEECH=1` | Also runs speech to text on a sentence made with `say`. |
| `CUT0_FCPXML_DTD=/path/to/FCPXMLv1_14.dtd` | Validates every export against Apple's DTD with `xmllint`. |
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
