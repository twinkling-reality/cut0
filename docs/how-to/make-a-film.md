# Make a film, from the footage to the finished file

For an agent that cuts a film in a folder of its own, with no editing program. The person decides the story and the songs,
watches each cut in cut0 and leaves comments on it. Your part is everything between. Below, `cut0` is short for
`node <the cut0 folder>/bin/cut0.mjs`.

1. **Begin.** `cut0 use`, then the command it names: `cut0 kit begin . --asked <their message>`. Its answer is all a first cut
   needs. Look at the pages of pictures it made, all in one go. Ask the person what it says to ask, at once, and go on: what the
   film is about, its parts and its song are asked for as long as they have not said them. What they say goes on their Film page
   with `propose` (`story_plan`), and `Use this story` makes it theirs.
   Where you are not sure what they will like, show a few moments first with `show_footage` and pass on each yes and no with `relay`
   and the clip's seconds ([how](notes-from-chat.md#yes-or-no-to-single-moments-before-there-is-a-cut)).
2. **Lay the story**, one line for each shot: the clip, what of it, and why it is there. The page of `begin` has the command to
   copy, with clips of this film in it, the parts they agreed to and the song they want. A song nobody named is not in it: do not
   pick one for them in silence.

   ```
   cut0 run cut0 kit lay . - --make --name cut-1 <<'STORY'
   song Old Street, 90 s, big at 52 s
   # Before it opens
   MVI_0412, 2-7 | she lights the oven
   MVI_0431, "My father" ... "at four in the morning" | what she says of him
   # The door opens
   MVI_0440, 5 on big | the door opens as the song gets big
   MVI_0466, 2-9, long, fade 2 s | the street is empty again
   STORY
   ```

   cut0 works out the frames: every cut on a beat, each sentence whole, what has to land on its place, the song down under the
   voices, all of it as long as you said. Do none of that by hand. It picks no clip. The answer says what could not be had, what
   it chose where you said nothing, and names a page of pictures of the cut.
3. **Look at that page**, mend what is not as you meant it (`cut0 run cut0 kit lay . --say "V5: 4-7" --say "drop V8" --make --name cut-1`), and stop when it is.
   `cut0 kit voices .` says every line that is heard, how far it stands over the song and whether an end of it is cut off.
4. **Send it**: `cut0 kit send . --name cut-1 --told "What this cut is, in a sentence or two." --happens "Before it opens=What happens in this part, in a sentence."`, that once for each part. It plays on their page. Where they
   want a file too: `cut0 run cut0 kit export . --to cuts/cut-1.mp4`, which writes the list of its shots beside it, and over nothing.
5. **Tell them** what is in it, by the clock of the film ("the water lands at 0:15"), and end with the line cut0 gives you.
6. **Their comments** come with your next turn (`cut0 inbox`). Keep what they say in the chat with `cut0 call relay` in the same
   turn. Change what a comment means and nothing else, under a new name: `--declared` says what you meant to change, `--replies`
   answers each comment. cut0 stops a cut that changes more, or that takes back what they asked for.
7. **Change a cut** in lines that say what is new, by the clock of the cut they watched:

   ```
   cut0 run cut0 kit lay . --name cut-2 --told "What is new in it." --say "1:12: half as long" --say "back 0:26 of cut-1" --say "film at most 3:25"
   ```

   What no line names stays; the answer proves that on the finished movie and measures what is new. Write no program that changes
   the lists or checks the rest. [All that can be said](../reference/change-a-cut.md).

Every command says with `--help` what it takes. All that a line of the story can say, sending, comments, trying one part another
way, and the finished file: [A film, cut by cut](cut-by-cut.md).
