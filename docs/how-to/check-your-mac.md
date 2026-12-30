# Check what this Mac needs

One command lists what cut0 needs on this Mac, what is there, and the step that fixes each thing
that is not:

```sh
node bin/cut0.mjs doctor
```

It needs no running daemon. It changes nothing and fetches nothing: a step that fixes something is
printed for you to run, never run for you.

## Read the list

The second line says whether anything stops cut0 from starting. Then come the needs, the ones cut0
starts with first and the rest under the feature that uses them. Each is one of:

| State | Meaning |
| --- | --- |
| `ready` | It is there and works. |
| `missing` | It is not there, or not right. Under "To start cut0", cut0 does not start until it is fixed. Under a feature, that feature is off until then and the rest works. |
| `not needed` | It is not there, and only a feature you have to turn on or ask for uses it. |

A line looks like this, with the fix under it:

```text
Ingest
  missing     ffmpeg: Not on your PATH, so cut0 cannot make proxies, previews or stills, or measure loudness and motion.
              Fix: brew install ffmpeg
```

Run the command again after a fix. A check that gets no answer in 5 seconds (10 for the developer
tools) says so and counts as not ready.

## What each feature needs

| Feature | Needs |
| --- | --- |
| To start cut0 | Node.js 24; a data folder you can write to, with a database this cut0 can read and write, not one a [newer cut0](update.md#go-back-to-the-earlier-version) wrote to; the key folder that goes with it; a free port, or the cut0 of this data folder already on it. |
| Ingest | `ffmpeg` and `ffprobe`; 5 GB free where the data folder is, the space under which an unattended batch stops too. |
| Footage analysis | macOS 26 and Xcode or the Command Line Tools. cut0 builds its footage reader with them soon after its first start. |
| Face matching | Python with `numpy`, `opencv-python` and `onnxruntime`; the two AuraFace files in `models/auraface-v1` in the data folder. With them there, and `vision.faces` on, each new clip is read for who is in it with them, and those from before are done at the next start, one at a time, while cut0 has nothing else to do. cut0 does not bring them, and they have licenses of their own: the AuraFace pack is published under Apache 2.0, but a face detector with the same file name as the one in it is InsightFace's, which allows its models for non-commercial research only. Settle that before you use face matching in paid work. |
| Visual search | Python with those three, `sentencepiece` and `pillow`; the SigLIP 2 files in `models/siglip2-so400m` in the data folder. With them there, each new clip and photo is made searchable by what is in the picture, and those from before are done at the next start, one at a time, while cut0 has nothing else to do. |
| Local clip descriptions | `llama-mtmd-cli` and `llama-server`; the two Qwen3-VL files in `models/qwen3-vl-8b` in the data folder. With them there, and `look.here` on, the clips nobody looked at are [described by themselves](../explanation/happenings.md#where-nobody-looks). |
| Cloud clip descriptions | `ANTHROPIC_API_KEY`, or Claude Code. Off unless you turn `vlm.cloud` on: in Settings, under Permissions, "Let Claude describe clips from stills", where you also start it. What it sends is in [The owner, agents and privacy](../explanation/security.md#stills-of-clips). |
| Listen | macOS 14.2, the developer tools, the separation model's folder and Google Chrome. See [Listen to a clip](listen-to-a-clip.md). |
| Ask and Agent runs | Claude Code on your `PATH`, signed in. `doctor` does not start it, so it cannot see whether it is signed in. |
| Backups | A backup from the last day and a half, or one that holds everything in the log. Better: in a folder on [another disk](back-up-and-restore.md#keep-them-on-another-disk). |
| The service | Nothing more: the list says whether cut0 is installed to [start at login](start-at-login.md). |

The Python is the one named by `CUT0_PYTHON`, else a Python 3.11 in its usual places, else
`python3` on your `PATH`. Homebrew's newer Pythons refuse `pip install`; the fix then makes a
virtual environment beside the data folder, and the line above it says how to start cut0 with it.

## Check another setup

Give `doctor` the options you start cut0 with, so it looks at the same things:

```sh
node bin/cut0.mjs doctor --data /Volumes/Work/cut0-data --port 4790 --separate ~/models/separate
```

`--json` prints the list for a program to read. The command ends with 0 when nothing stops cut0
from starting and 1 when something does, so a script can ask before it starts cut0. See
[Command line](../reference/cli.md#doctor).

## What it looks at and what it does not

A file that holds a key, a token or the board link is only checked for being there and for who may
read it. It is never opened. Of the environment, `doctor` says which names are set and never a
value. Of your Claude Code chats it checks that the folder can be read, and opens no chat.

The programs it asks get your `PATH` and the like, and none of the keys or tokens set in your
environment.

The database is opened read-only. `doctor` compares the log's newest event with the log head in the key
folder, so it says when events are missing at the end or the key folder belongs to another log, and
counts the tasks of ingest that failed for a tool that is missing. It does not read the whole log
against its key: cut0 does that itself when it starts, and says so when they do not match.

## When the database cannot be read

`doctor` says which of these it is. Only the last is about the database itself:

| It says | Why, and what to do |
| --- | --- |
| busy | Another program has it open. Wait, or close that program. |
| you may not read it, or not write it | Its permissions were changed. The step is one `chmod`. |
| macOS does not let this program open it | Allow the app you run cut0 from in System Settings, or unlock the file. |
| could not be read | The disk may be away or have an error. Nothing is wrong with the file yet. |
| cannot be opened, the disk is full | SQLite needs a little room beside it. Free some space; that does not mean that it is damaged. |
| damaged | SQLite found it broken each time it was asked. [Restore a backup](back-up-and-restore.md#restore-a-backup), which keeps the old one. |
