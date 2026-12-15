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
| `CUT0_CHROME=<binary>` | The Chrome binary for the passkey test in a real browser. |
| `CUT0_TEST_CHROME=0` | Skips that test. |

The passkey test in Chrome runs when Google Chrome is installed. It starts Chrome headless with a
throwaway profile and a mock keychain, and gives every tab Chrome's virtual authenticator before
it loads a page, so no real passkey, Touch ID or keychain item is used.

The tests check that exports validate against the DTD. They do not import an export into Final Cut
Pro.
