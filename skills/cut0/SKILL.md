---
name: cut0
description: How to work with cut0, the local project memory for a video project. Use it when a task involves the project's footage, the owner's decisions and precedents, the review board, or an export for Final Cut Pro through the cut0 MCP server or the cut0 command line.
---

# Working with cut0

cut0 keeps what is known about a film on the person's Mac: what is in the footage, what they asked for and decided, and
every cut. It measures, plays each cut to them and hears what they say of it. You choose and cut.

**They say "use cut0".** Run `node <the cut0 folder>/bin/cut0.mjs use` in the folder you work in, say the line it prints to
them, and run the next command it names, `kit begin`, in the same turn. That one waits for their yes, keeps their message and
answers with all a first cut needs: every clip on a line, pages of stills, the songs, what to ask, and the exact next
command. Look at nothing before it, measure nothing it says, and write no program for what it does.

Always:

- **Only the person can turn on** what you may read or see (such as **Spoken Words** in Settings, Permissions, or via a `board_post` decision card with `detail.permission: "share.speech"`). Ask once and go on with what does not wait for it. Never sign in or press for them, and never ask them for a path or a key.
- **What they say of the film, keep in the same turn, in their words**: `relay`, each wish by itself. The next chat knows only that.
  Never make a no wider than it was said.
- **What they keep stays**: `kept_shots`, `locked_parts` and `not_to_touch` in `brief`. A clip in which somebody asks to stay out,
  ask about first.
- **A number they say is a clip**: "358, 650" are the clips with these numbers on their Footage page. Write `#358` wherever a clip
  is named, in a story too; answers have it as `number`. Without the # it is a file's name.
- **Is all of an album here**: `find` with `album: {names: [its file names]}`, or `{count, folder}`, and give them its line and the missing
  names. Do not count files yourself.
- **End a turn with the line cut0 gives you** for them, in what they will see and hear, by the clock of the film: no ids, rows or files.
- A refusal says which field to put right and how.

More, when you come to it:

- A film from the footage to the finished file: [Make a film](../../docs/how-to/make-a-film.md).
- Which order the film is told in: `cut0 kit stories .` before you order more than a handful of clips. Offer two or three ways; they
  choose, or change one, on their Story page, and `cut0 kit lay . --story` lays it: [Several ways to tell a film](../../docs/explanation/stories.md).
- A change to a cut that exists: say it, `cut0 kit lay . --say "1:12: half as long" --name cut-2 --told "..."`. The rest stays, and the
  answer proves it, so write no program for either: [Change a cut](../../docs/reference/change-a-cut.md).
- A film other chats worked on: `cut0://so-far/<project>` first, and go on from there.
- Something you made that they love, such as a 3D opening: write down how, a guide with `made`. What they loved in another film is
  told as a chat starts: offer what makes it work, never copy it: [Levels](PARTS.md#levels).
- More than a few dozen clips: look at them once with `cut0 kit look .` and write down what happens in each. Then `find` has the
  right clip by what happens in it, for you and every chat after you. `cut0://happenings/<project>` is the film told that way.
- They are confused about their films, or something came into the wrong one: `cut0 films` says what each holds and what
  looks wrong, and `cut0 films propose` puts all that would set it right to them on one page. Never guess which film they mean.
- What cut0 can answer, by what you want to do: `cut0://ask`. A tool: `cut0://ask/<tool>`, or `cut0 call <tool> --about`.
- One subject, such as searching, music, precedents, asking the owner, roles, Final Cut Pro: [PARTS.md](PARTS.md), or
  `cut0://skill/<part>`. `cut0://skill/parts` lists them.
