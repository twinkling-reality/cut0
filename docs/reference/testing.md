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
