# Run cut0 as a Mac app

The app is cut0 in a window of its own, for Macs with Apple silicon and macOS 26 or newer. It has
everything inside: nothing else is installed first, and nothing is typed in Terminal to start it. There
is no finished app to download yet: [build it](#build-it) from this repository.

## Open it

1. Put `cut0.app` in your Applications folder and open it from there. Opened where it was downloaded, it
   asks to be moved first: macOS runs such an app from a place that goes away again.
2. The window opens on an empty film. Press `J`, or click the empty place, and choose the folder your
   footage is in. cut0 reads it and leaves it where it is.
3. **Example Film** (`Cmd+2` in the File menu) shows a small made-up film in a temporary folder that is
   removed afterwards. **My Film** (`Cmd+1`) goes back to yours.
4. When your agent has something to show, it ends its answer with a link (`cut0://see/...`, `cut0://p/...`,
   `cut0://x/...`, or `cut0://at/<film>/...` for a page such as Settings). Opening that link brings the app window forward at what it names.

## While it runs

- Close the window (`Cmd+W`) and any playing video pauses while cut0 stays on in the menu bar, so that
  your chats can still reach it. Reopen it from the menu bar, the Dock, or the Applications folder.
- **Quit cut0** (`Cmd+Q`) stops it, along with the cut0 it started.
- **Open at Login**, in the menu bar, opens it when you log in, with no window. It is off until you turn
  it on.
- The app keeps its own window size, position, and zoom level across launches.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Cmd+1` | Switch to My Film |
| `Cmd+2` | Open Example Film |
| `Cmd+,` | Open Settings |
| `Cmd+Shift+B` | Open in default browser (useful for passkeys / Touch ID) |
| `Cmd+W` | Close window (pauses video, keeps cut0 running in menu bar) |
| `Cmd+[` / `Cmd+]` | Back / Forward |
| `Cmd+R` | Reload page |
| `Cmd+=` / `Cmd+-` / `Cmd+0` | Zoom In / Zoom Out / Actual Size |
| `Ctrl+Cmd+F` | Enter / Exit Full Screen |
| `Cmd+Q` | Quit cut0 (and stop its daemon) |

## Passkeys and Touch ID

`cut0.app` signs itself in automatically using the local one-time `board-link` stored in your key folder,
so you do not see a login screen in the app. If you have enrolled a WebAuthn passkey and need to sign an
action with Touch ID, use **File → Open in Browser** (`Cmd+Shift+B`): `WKWebView` does not expose full
WebAuthn platform passkey prompts the way Safari or Chrome do. When WebAuthn is unavailable in the app
window, cut0 reports that explicitly instead of silently cancelling or bypassing passkey verification.

## When something stands in the way

- **macOS keeps a folder shut.** The page says so, and its button opens System Settings → Privacy &
  Security → Files & Folders directly. Back in the app, the folder is tried again by itself.
- **cut0 cannot save your film.** Its record was damaged. **Go back to the last good copy** says which one
  that is (including compressed `.db.zst` backups), asks once, and starts cut0 on it. What came after
  that copy stays in the data folder as `cut0.db.replaced-<time>`; nothing is deleted.
- **The disk is almost full.** Free some space and reading in goes on by itself.

### Native tools and optional models

The app bundles and signs all three Swift helper binaries (`cut0-extract`, `cut0-voice`, and
`cut0-listen`) so first ingest does not pause to compile them.

Visual search (SigLIP 2 / CoreML) uses compact int8 (`dim + 4` bytes) storage with transparent legacy
float16 decoding. Model files and Python/ONNX Runtime are optional and not bundled inside `cut0.app`; if
you install them separately, set `CUT0_PYTHON` and optionally `CUT0_SIGLIP_DEVICE` (`auto`, `coreml`, or
`cpu`) in your environment before launching the app. `cut0.app` forwards those non-secret settings (plus
`CLAUDE_CONFIG_DIR`) while stripping secrets such as API keys.

## When cut0 runs here already

There is one cut0 on a Mac. One that runs, started by hand or as a [service](start-at-login.md), is
joined: the app shows it, starts none beside it, and leaves it running when you quit. When somebody
stops it, the app says so and waits for you.

One you started by hand before, from a clone of this repository, is found when it does not run. The
app asks before it starts it, because an app with a newer cut0 can bring your log to a form the clone
cannot read. Its data stays where it is.

The chats you connected stay connected, also when you move its data to the app's folder or put the clone
away. At its next start cut0 takes over their keys and writes the lines in their projects again where those
lead nowhere now. Its log names each folder. A chat that is open hears cut0 again once you start it anew. Lines you took
out are not put back, and a copy of a data folder that is still in its old place takes nothing over.

## Where it keeps things

A new person's data is in `~/Library/Application Support/cut0/data`, and the keys are beside it, as
[files](../reference/files.md) says. cut0 answers on port 4756, or on the next free one if another
program has it the first time. From then on the port stays the same, since your chats have it.

## What it does when

| What happens | What the app does |
| --- | --- |
| The Mac sleeps | Nothing. It looks at cut0 when the Mac wakes. |
| cut0 ends by itself | It starts it again. After five times in a row it stops, says why, and has a button that shows its log. |
| Somebody stops cut0 | It says so and has a button. |
| Another program has the port | It names the program, waits, and starts when the port is free. |
| A newer app is put in its place | It stops its cut0 and opens the new app, which starts cut0 on the same data. |
| The app is moved while it is open | It says to quit it and open it from its new place. |
| The disk with your data is not connected | It says which, and starts when the disk is there. |
| A clip is in AV1 | The chip reads it, from the M3 on. On an older Mac the clip says to put a copy in H.264 or HEVC in the folder. |

## Build it

You need Xcode or its command line tools, and two files that are never fetched for you. `mac/vendor.sums`
names them with their checksums:

1. Node.js, the archive for Apple silicon, from [nodejs.org](https://nodejs.org/dist/).
2. FFmpeg's source, from [ffmpeg.org](https://ffmpeg.org/releases/).

Put both in `mac/vendor`, then:

```sh
zsh mac/ffmpeg.zsh
zsh mac/build.zsh ~/Desktop
```

The first builds FFmpeg under the LGPL, with no part that is under the GPL: pictures are encoded by the
Mac itself. The second makes `cut0.app`, signed for this Mac alone. To try the app with the Node.js and
the FFmpeg this Mac has, without the two files, add `--this-mac`.

For other Macs it is signed with a Developer ID certificate and checked by Apple:

```sh
zsh mac/build.zsh out --sign "Developer ID Application: <name> (<team>)"
ditto -c -k --keepParent out/cut0.app out/cut0.zip
xcrun notarytool submit out/cut0.zip --keychain-profile <profile> --wait
xcrun stapler staple out/cut0.app
```

Whoever gives the app to others also gives the source archive of FFmpeg beside it, the exact one, with
the line it was built with. That line is in the app, in `Contents/Resources/licences`. The
notices of the projects cut0 itself follows are in the app too, in
`Contents/Resources/engine/THIRD_PARTY_NOTICES.md`.

`node mac/check.mjs` walks an app built with `--check` through everything above, in a made-up home.
