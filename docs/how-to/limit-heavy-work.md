# Keep heavy work inside limits

Reading footage and Final Cut libraries, previews, exports, finished films, speech and picture tools are
heavy work. cut0 runs so much of it at once as your Mac can stand, starts nothing new while memory is
short, and stops a job that takes too much. The same limits hold for what an agent runs, when it puts `cut0 run` before the command.

## The four limits

In Settings, under This Mac. Choose one, press Return, type the number, press Return. An empty field goes
back to the default.

| Limit | What it does | Default | On a Mac with 10 cores and 32 GB |
| --- | --- | --- | --- |
| Parallel Jobs | More jobs than this wait for their turn. | As many as cut0's own kinds of work run side by side, at most one for every 2 GB of memory, at most 16 | 8 |
| Memory per Job | A job that takes more, with every program it started, is stopped. | A quarter of the memory, 8 GB at least, 32 at most; half of it on a Mac with less than 16 GB | 8 GB |
| Time per Job | A job that runs longer is stopped. Where one job works through many clips or pieces, each counts by itself. Time while the Mac sleeps does not count. | 120 minutes, 240 with fewer than 8 cores | 120 min |
| Free Memory | No new job starts while less memory than this is free, or while macOS warns that memory is short. Only the list of new clips is still made, one file after the other, as it takes next to none: down to half of this. | A fifth of the memory | 6 GB |

While the load of the Mac is high, the steps of reading footage that nobody waits for leave one of the jobs at once free. With
Parallel Jobs at 1 they wait until the load is down.

## Who goes first

When more wants to run than there are places, the next free place goes to:

1. what you wait for in cut0 yourself,
2. the film with the first place, if you gave it to one,
3. whoever has the fewest places now, and of those the one who got one longest ago. A chat with ten commands does not go
   before another chat's only one,
4. cut0's own background work: the analysis that nobody waits for and the small copies.

With three places or more, a chat's `cut0 run` commands never take the last one, so that another chat can begin at once.
Background work also makes room: when somebody has waited two seconds and every place is taken, the job of it that began
last is stopped and done again later. One that was stopped twice is let finish.

**First Place**, in Settings under This Mac, is the name of a film or None. Its work starts before work on the others,
and it takes all places but one while others wait. cut0 knows a command as work on that film by the folder it runs in:
the film's footage, a folder its versions are followed in, or the folder of a chat that works on it. A command that runs in another
folder counts as other work. Only you give the first place.

A chat is known by the number its program gives it, else by the window of the terminal, else by the folder. The helpers of one
Claude Code chat count as that chat.

A change counts from the next job on; a job that runs keeps the limits it began with. Only you set them: no
agent can. They are kept for this Mac alone, so a cut0 that moves to another one works them out anew.

Two limits are not settings. A job may have 200 programs running at once: no work on a film comes near it, and
a command that starts itself over and over is past it in a second. And when the Mac runs short all the
same, under half of what is kept free, the biggest of the jobs that run is stopped, if it takes 1 GB or more.

## When a job was stopped

cut0 says so where it says what else failed: in the folder of footage, at the preview, in the answer of the
export. It says what the job took, what a job may take, and where to change that:

```
Stopped: it took 17 GB of memory and a job may take 16 GB. Change it in Settings, This Mac.
```

What was being written is removed. Once you have raised the limit, the folder in Settings offers to try it
again ([Try again](ingest-footage.md#try-again-what-failed)).

## Your own commands, and an agent's

```sh
node bin/cut0.mjs run ffmpeg -i in.mov out.mp4
node bin/cut0.mjs run zsh cut-the-film.zsh
```

The command runs where you typed it, with your rights, its own input and output. cut0 starts nothing for it and
need not be running. `cut0 run` waits for a place among the same jobs at once, counts the command with
everything it starts, stops all of it over a limit, and gives back the command's own exit code
([Command line](../reference/cli.md#run)). A `cut0 run` inside another takes no second place.
What a stopped command had written so far stays where it is: cut0 does not know which files are its own.

A chat that [hears cut0 by itself](agents-hear-by-themselves.md) is told once, when it starts on a film with
video, to put `cut0 run` before ffmpeg and any other heavy command, and which of cut0's own answers need
no command at all. The page of `cut0 kit begin`, which a chat starts with, says it in one sentence too.

## What it cannot do

- **It does not stop a program that an agent starts without it.** cut0 tells the agent once; whether the
  agent does it is up to the agent. A command without `cut0 run` takes as much memory as it likes, and cut0
  only sees that less is free, and starts nothing new itself. `cut0 run` helps an agent that works with you;
  it is no wall against one that does not want it.
- A program that cuts itself loose from what started it, twice and within a moment, in a command typed
  in a terminal, can be missed. Away from a terminal, as in an agent's shell, it is found by its process group.
- What macOS does for a command in a process of its own, such as the Mac's video encoder, is not counted as
  the command's memory. It is part of what is no longer free.
- A job is looked at once a second, `cut0 run` ten times a second. One that takes many GB within that moment has them
  until the next look.
- Agent runs and Ask are not heavy work to cut0: they have [limits of their own](../reference/runs.md).
