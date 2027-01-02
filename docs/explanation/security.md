# The owner, agents and privacy

cut0 is built for one owner and many agents on one Mac. The owner's decisions must be the owner's,
and the owner's footage, file names and private words must reach an agent only when the owner says
so.

## The owner's session

At its first start the daemon makes the owner's session secret (32 random bytes) and keeps it in the
key folder. A browser gets it when the person [allows it on this Mac](#signing-in-on-this-mac), by a
one-time link, of which cut0 makes one at each start, or with a passkey: a cookie no page script can read
keeps that browser signed in until 30 days after its last visit, through reloads, restarts and updates. Board and owner requests without the secret get 401, and media URLs on the
board are signed with it, each for an hour.

The link works once, and opens the board as the owner until then. It is printed to a terminal only, never
into a file or a pipe, so no log holds one.

**A browser does not keep cookies apart by port.** The cookie is bound to the name `localhost`, so a
browser that is signed in to the board also sends it to a page of any other program it opens at
`http://localhost:<another port>`, and to whatever answers on cut0's own port while cut0 is stopped. Such
a program can act as the owner with it: with no passkey enrolled it can do all the owner can, and with one
it can read the board and do the few things that stay [session actions](#the-owners-passkey), though not
write an owner action that needs the passkey. A page of another site cannot get the cookie sent in the
background, from a frame or a picture (`SameSite=Strict`), but the browser has only to open that address
in a tab, and a link or a page that sends the tab on is enough. So enrol a passkey, open no `localhost` address of a program you do not
trust in the browser you use for cut0 (a container, a forwarded port, another user's program), or use a
browser profile for cut0 alone. `POST /api/session/logout` with `{"rotate": true}`, sent from the board,
makes every copy of the cookie worthless; the board has no button for it yet. Sign out, in Settings, takes the
cookie out of that one browser only.

### Signing in on this Mac

The page's Sign In asks cut0, and cut0 opens a window of macOS: which browser asks, a number, Cancel and Allow.
The page shows the same number, and Allow signs that one browser in.

- Only the board's own page on this Mac may ask: the exact origin, as for every owner route. A script can send a
  browser's headers, so cut0 also looks at which program holds the other end of the connection: one that is no app
  in an Applications folder, or a browser another program drives (headless, or with remote debugging), gets no
  window.
- The answer comes from the window alone. No route, tool or key of cut0's gives it. Return and Esc are Cancel.
- The number is for your eyes: press Allow only when the page in front of you shows it. The browser's name says
  which app asks, not which page or who pressed Sign In there.
- One window at a time, which no other ask takes the place of. It ends after a minute, and with its page. Five
  asks in ten minutes.
- The session goes once, to the page that asked. Who was let in and when is in `signed-in.jsonl` in the key folder,
  and in cut0's own log file.

An agent that works in your own browser can press Sign In there, and a program you gave control of this Mac
(Accessibility) can press Allow. So allow only what you asked for yourself.

Owner actions take two requests. The first (`POST /api/owner/begin`) returns the events the action
would write and a challenge: SHA-256 over those events, the log head and a random nonce, usable
once, for five minutes. The second (`POST /api/owner/finish`) sends them back, and the daemon
writes them only if they are the same events. Owner routes take requests only from the board's
exact origin: a page on another localhost port is another origin.

## The owner's passkey

A passkey (WebAuthn, relying party ID `localhost`, the board's exact origin, user verification
required, attestation `none`) signs the owner's challenge with Touch ID or the device's PIN. Once
one is enrolled, every owner action needs its signature: begin returns `publicKey`, the options for
`navigator.credentials.get`, and finish takes the result as `assertion`. Without it, or with one
that does not verify, nothing is written (401), and the session alone is refused.

Owner events then record proof `"passkey"` with the credential and the assertion, so each one can
be checked against the enrolled key later, with `cut0 passkeys verify`. The passkeys are owner
events of kind `passkey` in the log, read from it at every start; only the owner can write them.
See [Enrol and manage passkeys](../how-to/passkeys.md).

A few actions stay session actions even with a passkey enrolled because they write nothing to the
log of record: starting a run (`POST /api/owner/run`, which spends money up to the saved limit only, refuses
a higher one, and is visible to the owner and stoppable at once), stopping a running run (`POST /api/owner/run/stop` on a live
run), holding an auto-starting plan (`POST /api/owner/run/hold`), and revealing hidden reasons
(`reveal`). Agreeing to a plan (`run_go`, also with a higher limit), declining a waiting plan
(`run_decline`), picking a version (`run_pick`), and asking again with a higher limit (`run_again`) write `run_decision` events to the log and require the passkey once enrolled.

Four more write nothing: `POST /api/owner/choose-folder` opens the Mac's own window for choosing a folder
and gives the page the path chosen, `POST /api/owner/count-folder` counts the clips in it,
`POST /api/owner/leaving` says what a folder taken out would take with it, and `POST /api/owner/show-in-finder`
points at the file of a held clip in Finder. Like every owner route they take the board page with the
owner's session and no agent's key. What runs is `osascript` with fixed arguments, or `open -R` with the
path cut0 recorded for that clip, started without a shell; nothing a request holds is in it, and no key is
handed on to it. The folder is added by the `ingest` action after that, which looks at the folder again,
and taken out by `take_out`: both are owner events, so both ask for the passkey once one is enrolled, and
no agent can do either. A clip that left with its folder is in no read of an agent, not even by an id it
had before.

## What this does not cover

- Until a passkey is enrolled, owner events record proof `"session"`, and any program that has the session
  can act as the owner: one that can read the key folder, and one the owner's browser opened at another
  port of `localhost` ([above](#the-owners-session)).
- The line that connects a chat carries its key, so the key is in the shell's history and, while the line
  runs, in the list of running programs. With a yes to the chat's hooks the same line takes the key out of
  Claude Code's settings again and puts [a program with no key in it](../how-to/connect-an-agent.md#a-chat-that-lost-cut0)
  there. Claude Code's own `.mcp.json` form, which the board's answer to
  `connect` gives too, keeps it out of both.
- Whoever reaches an empty install first enrols the first passkey. That is why its fingerprint is
  shown to the owner, to keep and pin with `cut0 passkeys verify --pin`.
- cut0 finds the key folder of a data folder that was moved by the key that made its log. It
  compares a log with the log head its key folder last kept, in this place and in the places it was
  moved from. A whole other log of this Mac's, put where no log was before, is not told from one you
  put there.
- When cut0 finds no key for a log, it says which key folder the data folder names as the last one used.
  Whoever can write in the data folder can write that name, so start with it only if you know it as
  yours. cut0 never reads a key because of it.
- When cut0 was ended without a stop, it opens a long log as it left it and checks all of it while it
  runs: for some seconds with a million events, for a minute or two with ten million. A change that
  another program made to the database after that end is not met this way: it moves the time macOS keeps of the
  file's last change, and then all of it is checked before anything is shown. What is found only by the
  check that runs beside is a disk that gives back other bytes than were written, or a change by somebody
  who also set this Mac's clock. Until then such a line counts: you and agents read it, cut0 acts on a token or a
  hold in it, and what is written meanwhile comes after it in the log, so a backup from before does not have that.
  A backup made then says that its log does not hold together, and takes no good one's place.
  Then a changed event is named, cut0 writes nothing more to that log, and the next start refuses it; a changed
  view is built again. When that check cannot be made to its end, the next start checks everything first, and
  `--verify-full` does at any start. On a disk that keeps times to a hundredth of a second or worse (HFS+,
  exFAT) everything is always checked first.
- What another program writes to the database through SQLite while cut0 runs is found at the next start, and an
  event it added within a minute. When it cuts events off the end, cut0 says so in its log and goes on from what is
  there: a backup may have them. Bytes it writes into the file itself are found at the next start
  too, but not when it wrote them in the same second in which cut0 wrote. After a stop, cut0 then takes the
  database as it is: a changed event is found by the next backup, which reads the whole log, and a changed view by
  a start with `--verify-full`.
- After a [new chain](../how-to/lost-key.md), whether an event before it was changed while the key was
  lost cannot be known.
- The browser's prompt names the site, not the action. The board page should show the exact events
  being signed next to the button.

## A yes typed in a chat

You may be away from this Mac and still talk to a chat on it, from a phone. With **Allow by Chat** on (`chat.yes`: Settings, Permissions, off
until you turn it on), a yes you type there is enough for what is free, stays on this Mac and can be undone. That is Find Moments and nothing
else so far. What costs money, sends anything away, deletes, or shows what is private stays a press of yours in cut0.

cut0 never takes the chat's word for it. The chat is given a question with a code in it and puts it to you at the end of a message. When it asks
again, cut0 looks for that question in Claude Code's own record of the chats on this Mac, and takes the answer only where the first message after
it is marked by Claude Code as typed by you and is a plain yes. A message from another chat, the result of a tool, a page an agent read and a "yes, but"
are none. A question is open for a day.

What the yes gives is that one thing, to that chat, in that film. It is kept as a yes in a chat, never as an action of yours, and Settings lists it
under Allow by Chat. It ends when you turn off Allow by Chat or the thing itself, or disconnect the chat. For this cut0 reads the chats
written to since the question was given out, on this Mac alone, and keeps none of their words. A folder it is told never to read is left out.

A program of yours that writes into Claude Code's own files could forge such an answer, as it could read the lead's token: this guards against
a chat that is mistaken or misled, not against a program that means harm.

## Lanes and scopes

Every agent works as a lane, and the lane comes from its token. The daemon stores only the token's
hash, but for a chat whose hooks you turned on ([below](#a-chats-key)). The lead's token is in the data folder's `lead.token`; the `cut0` command sends it on this Mac alone,
and only to what has shown that it knows it
([how](../reference/http-api.md#the-question-before-the-leads-token)). A lane token can read, propose, post and export by default; it cannot ingest, relay the
owner's words, mint tokens or write anything as the owner. Each lane has a budget of calls a
minute, posts an hour and claims an hour.

A token that mints grants only its own scopes and at most its own budget, and never mints for a
lane that has a live token, for the lead's lane, or for a lane another lane minted first (with one
answer for that lane live or not); only the lead revokes the lead's token. A lane other than the
lead mints in its minting tree, the lanes under the lane the lead made: a tree holds at most 20
live lanes and mints at most 60 lanes an hour. Revoking a lane, or its last live token, revokes
every live lane minted under it, and under those in turn, and a token that expires never has the
`tokens` scope, so no lane outlives the one that minted it. No agent joins as the `lead` or `owner`
role, or as a name that looks like one (letters of other scripts, digits and symbols that Unicode
lists as confusable with theirs, characters that show nothing, and the pairs `cl` and `vv`, which
look like `d` and `w`, are folded first, with the lookalikes of `c` and `v` too). So a token given
the `tokens` scope cannot grant itself more, multiply itself without bound, pass as the lead, cut
the lead off, or take over another agent's lane, its inbox and checkpoints.

An agent connected to one film hears of that film alone, and writes only there
([data classes](#data-classes)). One that hears of all films reads their names, their parts and versions, and
what the owner asks there. Two things stay with their film for it too: what the owner typed in the chats cut0
follows, and, in `brief`, which chats work on it and on what.

## Keys in a text

The log cannot be edited, and what is in it is read by every agent of the film. So a text with a key to
cut0 in it, or with the one-time link that opens the board, is refused before anything of it is kept: in
what the owner types anywhere on the board, in every argument of every tool, in the name a client gives
itself, and in a version file in a followed folder, which then makes no version. The refusal says what it
was and what to do, and never repeats it. A key is known by its shape alone (`cut0_` and 32 letters), so
one of another cut0 is refused too. Where cut0 keeps what it did not ask for (a refused call in the
activity log, what a run or a Claude Code chat prints, its own log lines) the key is blanked. One written
with a space in it or in another encoding is not recognised.

If a key was shown to anyone, disconnect the chat it belongs to and connect it again: the old key is then
worth nothing.

## A chat's key

The key of a chat that is connected with a pasted line is in that line and nowhere in cut0: the log has its hash, and the
running cut0 has it in memory for a day.

When a chat hears cut0 by itself ([how](../how-to/agents-hear-by-themselves.md)), as one connected with a press does, commands that run
outside the chat ask cut0 as that chat, and need its key. So does the program that brings it cut0's tools
([`cut0 mcp`](../reference/cli.md#mcp)), which reads the key anew for each question. cut0 then writes it to one file in the key
folder, under `chats/`: mode 600 in a folder of mode 700, under a name made by a hash, never through a
link or into what belongs to someone else. It goes when you take the hooks out, when you disconnect the
chat and when its key ends, and a new key takes its place. It is in no backup, no log and no answer, and
the project's settings name the key folder, not the key.

What it opens: another program that runs as you can read that file, and can then ask cut0 as that chat,
for what the chat itself may read and write, until you disconnect it. Such a program can already read
the lead's token in the data folder, which opens more. A program of another user of the Mac can read
neither.

Before one of those commands sends the key, what answers at cut0's address has to prove that it knows
the key itself ([how](../reference/http-api.md#the-question-before-the-leads-token)). What the commands
bring back is what the same key gets through the tools: a private note or the words of a clip held back
there are held back here.

## Data classes

Every event has a class:

- **D**, derived: measurements, labels, structure and decisions. Any agent may read it.
- **P**, private: it leaves through the door only when the owner shares it, and then to the agents of that
  film and those given no film, never to an agent whose work is in another film. What is
  said in the footage (transcript lines) reaches them only when the owner turns on `share.speech` for a
  project, in Settings, Permissions or with Allow on the page of [`cut0 use`](../reference/cli.md#use), which opens nothing else, and the other class P records, such as private story records, the
  owner's words and private claims about the footage, library names, marker text, and owner-chosen Final Cut template or
  custom effect names, only when the owner turns on `share.private`. Custom template and effect
  parameter names are never stored in class D observations. A search that leaves class P out says so in
  its answer, in the same words whether or not something would have matched. An owner action that has
  nothing to keep private refuses class P. What is written from a class P record, or repeats its words,
  is class P too ([Story records](story-records.md)). What the owner typed in the chats cut0
  follows is class P with a rule of its own: the agents of that film read it, and an agent whose work is in
  another film never does.
- **N**, never: file paths, file names and proxies never leave the Mac through the door.

Before any class is asked, so is the film. A chat connected to a film hears of that film alone, whatever the class of the
rest: the title, the records and the counts of another film are in no answer, and one it names is answered
as one that does not exist, so it cannot find out that it is there. cut0 goes by the film the chat was connected to, not
by its key, so a chat connected earlier is held to it as well. A chat made for no film hears of all of them;
Settings says which each chat hears of, and [changes it](../how-to/connect-an-agent.md#what-a-chat-hears-of).
A name a chat picks for a lane, a role or a word of the glossary is one for this Mac: one that is taken is refused as taken,
without where.

One thing about spoken words is told without them. When somebody in a clip asks that it stays out of the video ("do not
put this in the video, okay?"), the agents of that film hear that it is asked and at which seconds, also while
`share.speech` is off, so that they ask you before they use the clip. An agent that did not know would put it in by
mistake. The words stay with the switch, and of a clip or a stretch you hold back nothing is told, not even this
([who asks to stay out](media.md#somebody-asks-that-it-stays-out)).

File paths, file names and held material never appear in anything an agent receives: a field that
would carry one is replaced with `[withheld: path]`, and text an agent writes is refused if it looks
like a path or a media file name. Words of yours that a chat passes on are the one exception: a file you name in them
("as final.mp4") stays, a path loses its folders, and a clip of the film loses the ending of its name. What an agent made itself in
the film's folder is named by its place there, so that the next chat can look at it: the movies of the tries in `taste`, the working file
of a guide. The place a file was taken (from its own metadata) is class N:
only the owner's own views show it.

The songs in a film's work folder are no exception: a chat hears of each by its id. It may ask for one by a file's name or
path, and is answered with the id. cut0 opens no file that a chat names outside the work folders of that film. Which file is
which, `cut0 kit song . --names` says in the folder of the film, as `cut0 kit clips` does of clips.

## Pictures and sound in a chat

Two things show footage in a chat. Each has its own switch, for each film, off until the owner turns
it on. Neither turns on the other, `share.speech`, `share.private` or `vlm.cloud`, and none of those turns on either.

**What the person sees** (`show_footage`, switch `chat.pictures`). The pictures and the sound go from
cut0 to the chat's window on this Mac and nowhere else. They are never in the tool's answer, so they are not in
what the chat sends to its model's provider, nor in the record the chat keeps. What goes there is the id of
the showing, the clips' ids and times, the agent's own reasons, and an address on this Mac that needs
the owner's session. In a chat that draws no views, the times of the loud moments go
with them, and the owner's names for the clips where the agent may read those. What is said is only named where it plays.

The view gets a ticket through the chat and trades it at cut0 for a pass, which the chat never
sees. A ticket works once, for one showing, within 20 seconds. A pass reads the small copies of that
showing's clips for 30 minutes, and ends at once when the owner turns the switch off, disconnects
the chat or holds what it shows. With the switch off for every film, the addresses do not exist.

What a program on this Mac could still do:

- One that reads the chat's record finds ids, times and reasons, and tickets that are spent. A ticket it reads
  before the view takes it, within its 20 seconds, gives it that showing's clips, and the view then says it
  could not open them.
- One that has the chat's key, which Claude Code keeps in its settings or cut0 in its key folder, can ask for a showing of its own
  while the switch is on, and so get small copies of any clip of that film that is not held, with the words spoken in what it
  shows, also while `share.speech` is off. Turn the switch off, or disconnect the chat, to end that.
- One that can read the key folder or the footage itself needs none of this.

**What the agent sees** (`look_at_frames`, switch `share.frames`). These pictures do leave the Mac: the
agent sends them to whoever runs its model, as it sends everything it reads, and the chat's record
may keep them. So they are small stills, at most `share.frames_call` a call and `share.frames_day` a day for the film, which only
the owner can raise. Nothing of a held clip or range is given, and what the owner changes while a
picture is made counts. Words spoken go with them only with `share.speech`. A chat given work in another film gets none, and cut0's own
runs never get any.

cut0 writes down every send before it answers: when, which clip and times, how many, whether words were allowed, and to which
chat. The list is `frames-sent.jsonl` in the data folder, which only the owner's account can read, and the owner
reads it at `/api/board/frames-sent?project=`. When it cannot be written, nothing is sent. A picture that has gone
cannot be called back: a hold or the switch stops only the next one.

## Holds

A hold covers the file and everything made from it. A held file, or a held range, is not analysed,
and no observation, placement, moment, transcript line or claim about it reaches an agent,
including transcript lines made before the hold, nor goes into an export by its id. A transcription
run records the padded ranges it had silent (`muted`) and gives out lines only while every active
hold sits inside them; a hold change or release remakes transcription with padded held ranges
silenced and cut out. A series over the whole
file loses its samples inside a held range and any sample measured from one, such as the motion of
the first frame after it. The copy cut0 serves of a file with held ranges is black over them, and
silences every short decoded frame touching a padded held range; sound from a lossy codec, which can come late by its encoder's priming and
spreads over a decoded frame, is silent from 12,000 samples at its rate before each range to as many
after it, and never less than a quarter second. A preview or an export of a range shows what is
held of it as black and silent: an export lays it as a gap, widened to whole frames so no held frame
is in the file, and does not name a file held whole. A file holds at most 64 ranges across its
merged asset and path holds: an agent's hold
that would give it more is refused, and the owner's holds the whole file. An agent's post and its
holds are written together or not at all. A hold follows the content id, so the same bytes under
another name or in another folder stay held, and a hold on a path holds, by its content id, the file
cut0 recorded there. The owner holds and releases from the board. A release by asset clears every
hold on that file, including the holds on the paths only it is recorded at; a path where another
file is recorded too keeps its hold, which still holds every file recorded there. A release by path
clears the hold on that path. After either, the file, or each file recorded at that path, is
analysed again under what is still held.

A hold is on the clip. Every file that cut0 tells to be the same clip
([The same clip in another file](../how-to/ingest-footage.md#the-same-clip-in-another-file)) is held with it,
by a `hold` event of cut0's own that names the file it comes from (`copy_of`), in the same write that holds
the first one or links the two. A held range is moved to the moment the other file shows it, with a tenth of
a second more on each side. A release of any of these files is written for all of them. A new file of the
length and shape of a held clip is looked at beside it before it is written down, so it is held from the
moment it is there. This needs the held clip's file: while that is away, a new file of it is told to be one
only once its own loudness and movement are measured, and is held from then on. When a link is undone, both
files stay held until each is released.

Some files cannot be told from a held clip, nor told to be another recording: nothing moves in either, they
have one length and shape, and the sound is the same. Beside a held clip such a file is held too, by a
`hold` event of cut0's own that names the held file (`like`). So is one with the same pictures and another sound,
or none. Where neither has a sound to go by, they are told apart by the time of recording, if both files give
one. The two are not linked. Released, such a file goes alone with its own copies, the release names
the pair (`apart`), and neither is held for the other again. Released with the held clip is what was held only
for looking like it. Beside a clip that is not held, what cannot be told is said to be no copy, and nothing else
follows from it.

The pictures and sound of a clip held whole are served to nobody, the owner's page included, since an agent can
read a screen or drive a browser; the owner looks at its file in the Mac's Finder, which only the owner's page
can ask cut0 to open. For the same reason the owner's page says only which clip it is: the name the owner gave it or its
file's, its folder, length, size and when it was taken, and what it looks like. What is seen, said or heard in it,
who is in it and its moments are in none of the owner's reads, lists or counts, and a search finds it by its name
alone. Nothing is thrown away: let go, all of it is there again. Of a clip held in part the owner's page leaves out
the words said in that part.

## Served files

Posts read only inside the folders cut0 serves: ingested folders and folders named with
`--footage`. A path outside them, a missing file, a folder, a file that is not media and a file
ffprobe cannot read all get the same answer, which names no file. Media is served only after the
opened file is checked to be inside those folders. Every refusal and error an agent gets has
absolute local paths and media file names blanked.

## What an agent asks for a folder

`cut0 use`, run by an agent, only asks, until you press [Connect Claude](#claude-connected-once). It looks at the folder with the agent's own rights and sends
cut0 what it found: the folders, how many clips, how long, what in them to leave out, and the names of
clips that versions there use. It looks at no picture, only at names, sizes, lengths and the camera a
file names. cut0 keeps that as a question, opens none of those folders, and answers with an address
that holds the question's number alone. The page shows each folder's whole path, so that the owner
sees what he says yes to, and not only what the agent called it.

The yes is an [owner action](../reference/owner-actions.md) like any other: from the signed-in board, with
the passkey when one is enrolled, for the lines still ticked and no more. An agent's key cannot write it,
and the lead's token cannot either. It is for what the page showed: when an agent changes what it asks while
the page is open, the press is refused and the page shows the new question. Each folder then goes through the checks below as if he had typed it.
The chat's new key is written to its file in the key folder and shown nowhere, not on the page either. With Claude
Code, cut0 puts the chat's lines into `.claude/settings.local.json` of that folder; with [another
program](../how-to/connect-an-agent.md#in-another-program), into the settings that program reads there. It writes
nothing else in a folder of yours, and what else is in those files stays. The page names the files of another
program before you press. A
no, and each line he took off, is kept, so that the same thing is not asked again until somebody passes
`--again`.

The key that chat gets cannot read a folder in, follow one, connect another chat or make a key, and no answer
of cut0's names a command to an agent that reads a new folder in without the press.

[`cut0 films`](../reference/cli.md#films) is the one read over all films. It takes the lead's token, as `use` does, and a chat's key is
refused. It holds titles, names of folders, counts and states, and no path. What an agent proposes there waits for the same press.

The two commands that would go past the page ask for you as well. `cut0 ingest` run without a key and with
nobody at a terminal asks on the page, as `cut0 use --footage` does. `cut0 board-link` prints the link that
signs in as you to a terminal only, never into a pipe, where an agent would read it.

This keeps an agent from doing it by the way. It is no wall against a program that runs as you and means to
go around it: such a program can open what you can open. It can read the lead's token and the link from their
files, or run a command in a terminal of its own making, and with the lead's token it reads a folder in with
no press. With a passkey enrolled it still cannot write the yes, or any other owner action that needs one.

## Claude, connected once

Connect Claude, on cut0's first page or in Settings, This Mac, is one press after which a chat of Claude Code
needs none. It is an owner action like any other, so no agent can press it. It writes in your home folder's
`.claude`, beside what is there: lines in `settings.json` that Claude Code runs in every folder, and a skill of
cut0's own that says what to do when you say "use cut0". Disconnecting takes both out again.

The lines run a small script in cut0's key folder. It compares the folder the chat is in with the list of
folders whose chats are connected, and ends when it is not among them. There it starts no other program,
reads nothing of the folder or of what is said in it, sends nothing and writes nothing down.

After the press `cut0 use` connects a chat at once, but only where nothing of yours is touched:

| What an agent asks for | What happens |
|---|---|
| A new film for the folder Claude Code itself runs in, with the versions and the footage inside it | Done at once. cut0 opens on the film with what it took in, and Undo |
| The film this very folder had before | Connected again at once |
| Another folder than the one Claude Code runs in, as when a page or a file the agent read tells it to go there | It asks |
| A folder in or around a known film's folder, or a film by its name | It asks, once for that folder: the chat will hear what is in that film |
| Footage outside the folder | It asks, with one button on the film |
| Claude Code runs in Documents, Desktop, Movies or another folder macOS made in your home folder | It asks |
| Footage whose copies could take more than a tenth of what is free on the disk | It asks |
| A second new film from the same chat | It asks |
| Where you pressed Undo, or said no | Nothing, until you ask for it yourself; then it asks |

When a connected chat runs `cut0 use`, with or without this press, the page of cut0 that is open shows its film,
unless you are writing there. Nothing is brought to the front: cut0 cannot tell whether you said it or the agent
did it by itself. Only where no page is open, one opens. cut0 does either for the film of the folder Claude Code
runs in, and for one chat not again within ten minutes.

Which folder that is, cut0 does not take from the command. It asks macOS which program is at the other end
of the connection, goes up from it to the Claude Code that started it, and takes the folder that one runs in.
Where macOS does not say, or one chat started another in another folder, it asks you.

The key such a chat gets is for its one film, as any chat's. What it did is in the log as cut0's own act, and
each record names your press.

This holds against mistakes, and against a web page or a file that talks an agent into something. It does not
hold against a hostile program on the same Mac: one that runs as you can start a program it calls Claude
Code in a folder of its choosing, and can read what you can read, with or without cut0.

## Folders the owner names

A folder of footage, a work folder and the folder the lead's `ingest` names are checked in one place. cut0
never reads in, or follows, its own data folder or key folder, a folder that holds one or a folder inside
one; footage and a work folder are never the home folder or one that holds it. They are compared by device
and file number up the tree, so another letter case, a link, or the path macOS keeps the same folder under
on its data volume is the same folder; a path by disk and file number (`/.vol/...`), or one that says how
links are followed, is refused. The owner's yes is for one path: the folder is checked again when the
action is written, when its reading-in starts and when its scan starts, and at none of them may a link have
put another folder there.

## What the media tools read

ffmpeg and ffprobe read only local files in media containers: no playlists, lists of other files,
network addresses or image sequences. cut0 opens each file itself (a link at its end is not
followed, a pipe is not waited on, only a regular file is read) and hands the tool the open file,
so the tool never reads a file's name as a pattern or a protocol, and a file's format is decided
by its bytes, not its name. Vision and ImageIO read a file only after ffmpeg, held to the same
rules, has read it as the kind expected. The jobs after a scan read a file only while it is still a
regular file at the real path the scan found: a file, or a folder above it, swapped for a link
since then is not read, and the job fails with a line that says so. Each file a job opens must be,
by the path the kernel gives the open file, at the path it was opened by or inside the folders cut0
reads, so a swap at any moment is caught; so must each file a preview render or a frame lookup
opens. Both paths are compared as the volume stores them, so a folder named in another case or
Unicode form, or through a link, still holds its files. A file with more than one link, which the
kernel may name by any of them, is also read by its name when that name is the file and its folder
is inside them. sips, which reads by name, reads a copy cut0 makes from the file it opened.

A file an agent names by path, in a post or a frame lookup, is read only where cut0 would read it
anyway: anywhere in a folder the owner named with `--footage`, and in a project's folder only at a
path an asset already has or where the folder's scan goes. So a hidden file or folder, a library
bundle, a folder the scan skipped and cut0's own data stay unread, with the same answer as a file
that is not there.

## What one lane can use

A lane cannot use up the Mac, the disk or the owner's place in line. A call over the lane's budget,
or over its minting tree's, is refused before the activity log keeps it, and only counted. A row of
the log keeps at most 8 KiB of a call's arguments, each lane at most its own share of the log, each
tree its head's, and the log 256 MiB in all: past a share, only what is over it is pruned, revoked
lanes (the one revoked longest ago first) and refused calls first. Past the total, the largest tree
is pruned only down to the next largest, and the lead's lane and the owner's own sessions last.
Every asset a lane read stays kept, however much it reads after, and revoked lanes hand theirs on,
so revoked heads hold one kept read an asset in all, cut0's own runs among them. Each call does only
a bounded part of a prune or fold, so none waits long on it (see
[The activity log](activity.md#retention)). Frame lookups and previews wait in short lines per
lane and for the agents in all, with the owner's apart; past them a call gets 429. Past four live
streams the oldest ends, at most 12 times a minute. A program with the owner's session is
the owner to cut0: it can take the board's place in the live stream that often, and no more.

## The network

The daemon listens on loopback only and answers only to its own loopback names, which blocks DNS
rebinding. It holds its port on both loopback addresses, `127.0.0.1` and `::1`, for as long as it runs:
`localhost` leads to either, so with another program on one of them it does not start. A write from a
page on another origin is refused. cut0's own code asks only other programs on this Mac, with two
exceptions: the public page it plays once you said yes to
[listening to it](../how-to/listen-to-a-clip.md), or once to the songs of a film, which is given nothing of yours, and, once you turn it
on yourself, [the stills of clips](#stills-of-clips). The board import reads only from loopback addresses
and aborts the response stream immediately past its byte cap (see
[Parser and import limits](../reference/limits.md)). No request that carries anything of a film follows
an answer that sends it on to another address. Library media resolution reads only regular
files inside the copied or named library bundle, never follows symbolic links inside the bundle,
and never follows `__BackupInfo.plist`'s `originalURL` to arbitrary host paths. An agent sends what
the door gives it to its model's provider; an Ask or Agent run does the same, as any agent lane
does. See [Runs](../reference/runs.md#what-leaves-the-mac).

### Stills of clips

A pass that describes clips can send stills of them to Claude. It is off until you turn on "Describe
with Claude" for a film (`vlm.cloud`), in Settings under Permissions, where the same is said
and where you start it:

- **What leaves:** small stills of a clip, 768 pixels at most on the longer side, with their times and the
  clip's length in a fixed text. Never a whole clip, sound, speech, a file name, a path or the film's
  name, nor a still of anything you hold back, or within half a second of it.
- **To whom:** Anthropic, at its own address with `ANTHROPIC_API_KEY`, or else through Claude Code, the
  program cut0 was started with for its runs (`--agent`). That same program is first asked two things on
  its own stream, neither of them a question to a model: which provider it is set up for, and
  the settings it goes by. The stills go only if it names Anthropic and no setting sends its calls to
  another address. A program too old to say gets none. It is not started at all where this Mac's managed
  settings send it elsewhere.
- **What that proves:** what Claude Code says of itself right before the stills go to it. cut0 cannot see
  the calls it makes. It says once more who serves it as it reads the stills: a no there is too late for
  those, which are counted, and its answer is thrown away. After any no, cut0 sends it nothing for five
  minutes, unless the program, its environment or the managed settings change before that. One that does not
  say it within 30 seconds gets nothing and is asked again, as the Mac may be busy: the fourth time is a no.
- **When:** only when you press Describe Clips there, when an agent whose key may add footage asks for it, or
  a program with your session does. A connected chat may not, but for the one you name there under Chat That May
  Start (`vlm.start_chat`, none until you do): it may start it for the clips no cloud model has described, and
  stop it. Your two limits hold for it, and an agent it connected may not. Turning it on sends nothing by itself. Right
  before the stills of a clip leave cut0 looks again at whether it is on, what is held and your two limits.
- **Before you start it:** Settings says how many clips and stills would go, about what they cost at the prices
  below, and which clips are left out and why: held back, not on this Mac, not read yet, or declined by the
  model. Only New takes the clips that no cloud model has described, All also those that another model did.
- **While it goes:** four clips at a time, and Settings says how far it is. Stop ends it, and so does turning the
  setting off: what is on its way is kept, as it is paid for, and no other clip goes. When cut0 is quit it goes on
  at the next start. It ends by itself at your limit, when a limit of your account is reached and when the stills
  may not go, and Settings says which.
- **Who pays:** Settings says it before a start. With `ANTHROPIC_API_KEY` in what `cut0 serve` was started with it
  is the account of that key, of which only the last four characters are shown. Else it is the account Claude Code
  is signed in to. cut0 asks it for that when you look at the row with the setting on, which starts the program,
  sends nothing of a film and asks no model. A Claude plan is not billed in dollars: the amounts are then what the
  API would charge for the same, as Claude Code counts them, and your limit goes by those.
- **How much:** the limits are yours alone. It stops at $60 for a film and sends 6 stills of a clip at
  most, until you set other numbers (`vlm.cap_usd`, `vlm.stills_max`). An agent, the lead's key included,
  may ask for less, never more.
- **What went:** every call is written down before its stills leave, so one that fails, or that cut0 does
  not live to see the end of, is counted too, and so is one of a clip that has left the film since. A cost
  that is not known counts toward the stop as the most it could have been, and Settings says that it is not known.
- **Which model:** one of those below, Sonnet 5.6 until you choose another (`vlm.cloud_model`). cut0 asks no
  model whose price it does not know. A clip is asked about once with each model, so a pass that is started
  again pays for nothing it has. A description that was cut off is thrown away, and its clip is asked about
  again the next time. A clip that a model declined to describe is not sent to that model again.
- **Not for each film:** what Claude said of a clip for another film on this Mac is written for every film that has
  the very same file, when the file is taken in and when cut0 starts, with the setting off too, as nothing leaves
  for it. Nothing is written of a clip that is held back in any part, and the other film is not named.

| Model | Dollars for a million tokens in | and out | How long Anthropic keeps it |
| --- | --- | --- | --- |
| Haiku 5.5 (`claude-haiku-5-5`) | 0.10 | 0.50 | up to 30 days |
| Sonnet 5.6 (`claude-sonnet-5-6`) | 2 | 10 | up to 30 days |
| Opus 5.6 (`claude-opus-5-6`) | 4 | 20 | at least 30 days |
| Fable 5.2 (`claude-fable-5-2`) | 8 | 40 | at least 30 days |

The prices are those Anthropic published on 29 December 2026 for its API. A still of 768 by 432 pixels is 448
tokens. Sonnet 4.6 and Haiku 4.5, which older films may be set to, are still asked where they were chosen.
How long it is kept is said there of the API with a key: what its safety systems flag is kept for up to two
years, whichever the model. Through Claude Code the terms of your own account apply: 30 days with Team,
Enterprise and an API account, and with Free, Pro, Max and Ultra 30 days, or five years while you allow your
chats to be used to improve Claude, which you set in your account at Anthropic.

The same pass can run on this Mac instead, with a model in the data folder, and then nothing leaves. An
agent whose key may add footage may name a program on this Mac that runs the model (`local_server_url`),
whether the setting is on or off. cut0 gives the stills to that program only if the connection it makes
is to this Mac's own address. What such a program does with them is outside cut0's reach.

## Where a run's model calls go

What leaves the Mac in a run is the request with paths and file names withheld, cut0's
instructions, and what the door returns (measurements, ids and class D records, plus transcript
lines or private records when the owner shares them).

- **Anthropic**: the agent sends it to Anthropic's API with the account the CLI is signed in to.

The data rule does not change: the door's filter is the same and class N never leaves.

Claude Code's managed settings apply to runs; a proxy they set is used as usual, and the run's
record says a proxy is in use.
