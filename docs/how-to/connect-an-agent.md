# Connect an agent

Every agent works as a lane, and the lane comes from its token. The lead's token, minted at first
start into the data folder's `lead.token`, mints and revokes lane tokens.

## Connect Claude once

With Claude Code, in Terminal or in the Claude app's Code tab: press Connect Claude on cut0's first page,
among your chats behind the button at the top right, or in Settings, This Mac. From then on, say "use cut0" to a chat in the folder of your film. Its film opens by
itself, with the versions and the footage in that folder, and the chat hears what you pick and write. cut0
shows what it took in, with Undo. It asks only when a chat wants more than its own folder:
[what it asks for](../explanation/security.md#claude-connected-once).

## Tell the agent to use cut0

The short way for any other agent that runs commands on this Mac, and for Claude Code without that press. In
the folder of your film, say to it:

> Use cut0 for this film.

The agent runs `node bin/cut0.mjs use` from that folder and gives you one line with a link. The link opens
the film with the question over it, and the same question stands behind the button at the top right of every
page, which then says "Connect Chat". It says what a yes means, and has a switch for each thing you can leave out:

- **It sees your comments and choices**: the chat gets a key of its own, and the program it runs in gets the
  lines that let it [hear cut0 by itself](agents-hear-by-themselves.md): Claude Code, or [another one](#in-another-program).
- **Its versions show up here**: [the folder it saves them in is followed](work-folders.md), read only.
- **263 new clips**, a switch: all the footage found there, with how long cut0 will be busy
  with it once this Mac has read in some footage before. Photos have a switch of their own, and a large place of
  them is off until you turn it on.
- **Spoken Words**, a switch that is off: agents can search what is said in your footage, so the words leave
  this Mac.

Press Connect, and all of it is done. Not now leaves the chat as it
is: Settings, Chats, Connect Chat keeps a Connect for it. Nothing is on before that press, and no agent can press it for
you. The chat goes on by itself after it: there is no path to type, no line to paste and nothing to restart. The
command it runs meanwhile, `cut0 kit begin`, waits for that press, keeps each wish of the message you wrote it, and gives it all
it needs for a first cut on one page: what to ask you, every clip, the songs, pages of stills, and what is still being read.
What you left out, a no, and footage you took out of the film again are remembered: the agent is told so, and
asks again only when you tell it to. Where you connected the chat and left the footage off, the card says how many clips and
photos are not in the film, and `cut0 use` and `cut0 kit begin` say the same to the agent. Files that arrive in the folder
while the card waits for you are counted in it, once a minute, as long as the agent's command waits too.

What an edit made is never asked for, wherever it lies in the folder: renders, exports, the pictures of an
animation, contact sheets, rendered pieces, the movies of versions. How cut0 tells them is in [the command's
page](../reference/cli.md#what-counts-as-footage). Where nothing is left that is sure to be footage, the question
asks about the rest, and the agent says how to add some: tell the agent which folder it is in, or choose it yourself in
Settings, Folders.

When the chat later uses clips from a folder that cut0 has not read in, or saves versions in one that it
does not follow, it gives you a link to the same question with only that in it, once.

If the agent does not know where cut0 is, say it once: "Use cut0 for this film, it is in <the folder you
cloned it into>", or give it the address of the repository.

Two things stay yours. A browser that has never been signed in asks you to sign in once: press Sign In on the
page, then Allow in the window your Mac shows. The agent never does that for you. And cut0 has to run: the agent can
start it, or gives you the one line that does.

## In another program

Say the same words in Codex, Gemini CLI, Cursor, Zed or Antigravity: "Use cut0 for this film." cut0 finds out
which of them the agent runs in, the question says its name and every file it would write, and your one press
connects it. From its next start it has cut0's tools in its own list, and hears what you decide:

| Program | What cut0 writes, in the folder of the film | How it hears |
| --- | --- | --- |
| Codex | `.codex/config.toml`, `.codex/hooks.json` | by its hooks, once you trusted them there: it asks, or type `/hooks` |
| Gemini CLI | `.gemini/settings.json` | by its hooks |
| Cursor | `.cursor/mcp.json`, `.cursor/hooks.json` | by its hooks: what you decided comes with the first tool it uses in a turn |
| Antigravity | `.agents/mcp_config.json`, `.agents/hooks.json` | by its hooks, once you trusted the folder there |
| Zed | `.zed/settings.json`, and a few lines at the end of the instructions it reads (`AGENTS.md` where there are none) | with the answers of cut0's tools, once you trusted the folder there |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json`: it has no settings for a folder | with the answers of cut0's tools; quit it and open it again |

Claude Desktop runs no commands, so another agent, or you in Terminal, runs `cut0 use --for claude-desktop` in the
folder of the film. When cut0 cannot tell which program an agent runs in, it says so, names those that are on this
Mac, and the agent runs `cut0 use --for <program>`.

- **See it first.** `cut0 use --show --for <program>` prints every character it would write, and asks and writes nothing.
- **Nothing of yours changes.** The rest of each file stays as it is, with its comments and its layout. No key is in
  any of them. A file cut0 cannot read to its end, one that is a link, read only or not UTF-8, and one that has a
  server called `cut0` you put there yourself are left alone, and the agent is told so before you are asked.
- **One press for each.** That Claude is connected for every folder counts for Claude Code alone: another program is
  asked about, with its files, each time.
- **Undo it whole.** Disconnect in Your chats takes all of it out, and the files and folders it had to make; Reconnect
  puts it back. What you wrote among cut0's lines stays. `cut0 hooks remove <chat>` in the folder takes them out for
  good, and names a file they are still in.
- **Leave them out of a commit.** Those files hold paths of this Mac, and a project you share may have them in it.
- Two programs in one folder are two chats, each with its own name.

Until its hooks have run once, and always where a program has none, what the agent has to know comes with the answers
of cut0's tools: the short brief with the first one, then what you decided and what is wrong with a version it saved.

Where each program keeps this is from its own documentation, read on 23 December 2026: [Codex, MCP](https://learn.chatgpt.com/docs/extend/mcp)
and [hooks](https://learn.chatgpt.com/docs/hooks); [Gemini CLI, MCP](https://geminicli.com/docs/tools/mcp-server/) and
[hooks](https://geminicli.com/docs/hooks/reference/); [Cursor, MCP](https://docs.grok.com/build/agents-window/mcp) and
[hooks](https://docs.grok.com/build/agents-window/hooks), where cursor.com/docs leads; [Zed, MCP](https://zed.dev/docs/ai/mcp),
[trust](https://zed.dev/docs/worktree-trust) and [instructions](https://zed.dev/docs/ai/instructions); [Antigravity,
MCP](https://antigravity.google/docs/cli/mcp) and [hooks](https://antigravity.google/docs/hooks); [Claude
Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers). cut0 is tested against what those pages
say, with stand-ins for the programs. Of the programs themselves only Codex (0.151.0) was tried: it lists cut0's server from
that file, and lists none once the chat is disconnected. Its hooks were not run in it.

## Connect a Claude Code chat with a line to paste

```sh
node bin/cut0.mjs connect --lane editor --title "The reel film" --project reel --data ../cut0-data
```

`connect` mints the lane's token and prints one line, with the token in place of `<token>`:

```sh
claude mcp add --transport http --scope local cut0 http://127.0.0.1:4756/mcp --header "Authorization: Bearer <token>"
```

Paste it into a terminal in the chat's folder. It adds cut0 to Claude Code's own settings for that
folder (the local scope, kept in Claude Code's per-user config), so nothing is written into the
folder. Behind it on the same line is `&& ... hooks add <chat> --tools`: it shows what would let the chat
[hear cut0 by itself](agents-hear-by-themselves.md), in which file of the folder, and the two `claude mcp`
commands that put cut0's own program in the place of the address, so that the chat [finds cut0 again by
itself](#a-chat-that-lost-cut0). It does both only if you answer `y`. Restart the chat, or open `/mcp` in it,
to see cut0. `claude mcp list`, run in the same folder, checks that it connects.

The token is printed once, on your terminal. cut0 keeps only its hash, and its logs blank it; with the
chat's hooks on it keeps the token too ([where](../explanation/security.md#a-chats-key)).
The pasted line stays in the terminal's history, and while it runs the token is in the list of running
programs; `cut0 disconnect` (below) makes the token worthless. Paste the line nowhere else: cut0 refuses
any text with a token in it, in an ask or a title too.

The chat needs no telling what to do. cut0's answer to `initialize` tells it to call `lane_resume`
first, then `brief` for its project; to show you footage with `show_footage` in place of a sheet of frames; that it proposes and the owner decides, and never edits the
owner's files; and what a refusal means. `lane_resume` names the lane's work and the project it is
on (`--title` and `--project` at the mint), and the scene or thread it writes on when it was given
one, or, with no project, where to find the project ids.

## See footage in the chat

Ask the chat to show you something: "show me the three best moments on the beach". It calls `show_footage`
in place of making a sheet of frames, and up to eight clips come back, each with its times,
the words spoken, the loud moments and the reason it is there.

- **In an app that draws views** the clips play in the chat, once you turn on Play footage in
  chats for the film (`chat.pictures`). The pictures come from this Mac and do not go to the agent.
- **In a terminal**, and wherever the app draws no views, you get the same as plain lines with one address. Open
  it in the browser you use for cut0: the clips play there.

Say yes, no or that you are not sure to each, in the chat or on that page, with your reason where you have one: a yes is kept for the
film and a no left out of it, also before there is any cut ([how](notes-from-chat.md#yes-or-no-to-single-moments-before-there-is-a-cut)).
On that page each plays large, its chosen seconds or the whole clip, and beside it stand what happens in it, the reaction, whether it
is in the film, and why it is shown. The agent is told what you answered already, so that it does not ask twice.

An agent can also ask for still pictures for its own eyes (`look_at_frames`). Those go to whoever runs its
model, so that is another switch, Still Pictures (`share.frames`), off until you turn it
on for the film. cut0 counts every picture and keeps to a limit a day. Both are
[settings](../reference/owner-actions.md#settings), and [Pictures and sound in a
chat](../explanation/security.md#pictures-and-sound-in-a-chat) says what leaves, when and to whom.

## More on connecting

`connect` takes every option of `token mint` (below). For another MCP client, `--json` prints the
`.mcp.json` entry instead of the line.

To disconnect a chat:

```sh
node bin/cut0.mjs disconnect --lane editor --data ../cut0-data
```

It revokes the lane's token and prints `claude mcp remove --scope local cut0`, to paste in the
same folder, with `hooks remove` behind it when the chat's hooks are on.

## Your chats on the board

Settings, Chats, Connect Chat opens them all; the button at the top right of every page shows those at work.
Each chat is one row: its name, what it
does now in its own words, and since when. Those at work stand first. Press a row for what it made today, to
see that in the film, or to ask the chat something. Settings for this chat opens its switches, and Disconnect,
which ends its token and those of the lanes it minted.

One that does not hear you says Not Connected, and carries a button:

- **Reconnect.** It was disconnected, or its key ended, and cut0 keeps its key for the folder it works in: the press makes it
  a new key there, and it hears you from its next step. There is nothing to paste.
- **Connect.** You said Not now to its question before: the press says yes to it.
- cut0 does not know its folder: the row gives the line to say in that chat.

### A key that has ended

A chat goes on calling with a token that was revoked or has expired when its folder still holds the
old line. Every such call gets 401 with the same words as a token cut0 never made, so the chat cannot
tell which it is. cut0 counts them for the owner: per chat how many and when the last one came,
without the token or any part of it. The row then says Not Connected and since when, and the button at the
top right says Reconnect Chat. Reconnect ends the token it had, if one still worked, and makes a new one for
the same lane with the same scopes, budget, scene, role and title.

A chat that was connected with a line you pasted, and whose hooks were never added, keeps its key in Claude
Code's own settings, where cut0 does not write. `cut0 connect --lane <name>` prints a new line for it.

### What a chat hears of

In Settings, under Chats, each chat says at Hears Of which films it is told of: the film's name, or All Films.

A chat connected to a film hears of that film alone. Whatever it reads, lists, searches or asks, no title, count, clip,
person, folder or record of another film is in the answer, and it is not told that there are others: a film it names
and does not hear of is answered as one that does not exist. A chat you gave work in a second film
hears of both. A rule you set for a brand, for yourself or for all your films still reaches it, without
the film it was first made in.

A chat made for no film, by `cut0 connect` with no `--project`, hears of all of them, and the command says so. Where
there is one film alone, the command connects it to that one.

To change it, choose the chat there, press Return, and at Hears Of pick This film or All Films. Whether your
answers start its next turn, whether its versions are shown, and whether cut0 reads the chat and keeps what you
type there are switches of the same row. The chat keeps its key, so there
is nothing to paste again. With This film, the agents it connected itself are kept to the film too. What it read before stays in the chat.

A Claude Code chat that cut0 only reads, from a folder under Footage in Settings, has no token, so
there is nothing to disconnect: turn its folder off instead. A chat connected to another film is
disconnected in that film.

These are owner actions, `connect`, `disconnect` and `chat_hears`
(see [Owner actions](../reference/owner-actions.md)); `connect` can also name a scene, a role and a title.
What they do is kept as the owner's: the token, and its end, name the owner's event, and the lead has
no part in it.

## A chat that lost cut0

Claude Code asks an address that stopped answering again five times, about half a minute in all. cut0 can
take longer than that to start, and then a chat that was open stays without it until you open `/mcp` there
and press Reconnect, although cut0 runs again.

A chat that has cut0's own program instead is never cut off. The program (`cut0 mcp`) runs as long as the
chat does, and asks cut0 anew each time:

- While cut0 starts, a question waits for it, up to 100 seconds. When none is there it waits 20 seconds, and
  for the next minute not at all. Then the agent gets one plain line: that cut0 is not running or still
  starting, that nothing was asked or written, and what starts it.
- What waited is sent once. When cut0 stops after a question reached it and before it answered, only a
  question that reads is asked again. Of anything else the agent is told that it may have been written, and
  to look first.
- The key is in no setting and no command line: the program reads it from [the file cut0 keeps it
  in](../explanation/security.md#a-chats-key).

The line of `connect` sets this up when you answer `y`. **A chat connected before that needs one line, once**, in a
terminal in its folder, with its own name in place of `chat-1`:

```sh
node <the cut0 folder>/bin/cut0.mjs hooks add chat-1 --tools
```

Then restart the chat. cut0 keeps a chat's key only while its hooks are on. If they never were, it says so: then
`cut0 connect --lane <name>` prints a new line for it.

An agent whose program takes an address only keeps the address, and connects again in its own way.

## Mint a lane token

```sh
node bin/cut0.mjs token mint --lane editor --data ../cut0-data
```

The token is printed once. The daemon stores only its hash. A lane has one live token: to replace
it, revoke it first (`token revoke --lane editor`), then mint again.

Options:

- `--scopes read,propose,post,export` sets what the lane may do. These four are the default:
  with them a lane cannot ingest (but for what the owner turns on: `agent.moments`, `vlm.start_chat`), relay the owner's words or mint tokens. The lead's token adds
  `ingest`, `relay` and `tokens`. No token writes anything as the owner. A token grants only
  scopes the token that mints it has.
- `--model <name>` records the model the lane runs on, for the lane's profile in the activity log.
- `--role <job>` names the lane's role, for example `Sound` or `Picks`. Without it the role is the
  lane's name. Give a known role's name when the job is the same; `brief` lists the known roles.
  `owner` and `lead` are no agent's role.
- `--title <work>` is the title of the lane's work. The lane joins the team of the lane that
  minted it, and `--goal <team goal>` gives that team's goal.
- `--project <id>` is the project the lane's work is on. It must exist. `lane_resume` tells the
  lane, so it never has to ask for the id. The lane then writes only in that project and
  [hears of no other](#what-a-chat-hears-of). A lane minted without a project reads every project and
  writes in any of them. With it, `--scene <scene>` or `--thread <thread>`
  gives the lane a scene or a thread (below).

Lanes named `run-...` are cut0's own Ask and Agent runs, and `lead` is the lead's: a token for
one is never minted by hand, and only the lead revokes the lead's. A lane belongs to the lane that
minted it first: a lane with the `tokens` scope cannot mint or revoke tokens for another minter's
lanes. The lead can, for every lane. A lane the lead mints heads a tree: the lanes it mints, and
those they mint in turn, hold at most 20 live lanes (as many subagents as one Claude Code session
runs at once by default) and mint at most 60 lanes an hour, revoked or not; past either a mint gets
429.

## Set a budget

The JSON API takes a budget with the mint (`POST /api/tokens` with the lead's token):

```json
{ "lane": "editor", "budget": { "calls_per_minute": 60, "posts_per_hour": 20, "claims_per_hour": 2000 } }
```

The defaults are 600 calls a minute, 120 posts an hour, 20,000 claims an hour and 64 MiB of the
activity log (`activity_bytes`, the lane's share; see
[The activity log](../explanation/activity.md#retention)). Each count is at most the minter's own:
a larger one, or one not given, becomes the minter's. A count that is not a whole number, such as
`"none"`, counts as 0. A lane past its budget gets 429. The lanes of a tree also share its head's
calls a minute and its share of the activity log.

## Give a lane a scene or a thread

The same mint takes `project` and a `scene` (its id or key) or a `thread` from the story, so one
agent works one scene or one thread:

```json
{ "lane": "music", "role": "Music", "project": "demo", "thread": "th40" }
```

The lane reads the whole film, and the door refuses its writes outside that scene or thread, with
the fix: propose outside it to the lead.

## Revoke a token

```sh
node bin/cut0.mjs token revoke --lane editor --data ../cut0-data
```

Revoking a lane, or its last live token, also revokes every live lane minted under it, and under
those in turn. The reply says how many lanes it ended (`ended`), the lane itself counted.

## Connect Claude Code by hand

The line `connect` prints is the whole setup. To write the server into a folder's `.mcp.json`
instead, for a chat whose hooks are on, name cut0's own program:

```json
{
  "mcpServers": {
    "cut0": { "command": "node", "args": ["<the cut0 folder>/bin/cut0.mjs", "mcp", "--lane", "editor"] }
  }
}
```

Or name the address, and keep the token in `CUT0_LANE_TOKEN`:

```json
{
  "mcpServers": {
    "cut0": {
      "type": "http",
      "url": "http://127.0.0.1:4756/mcp",
      "headers": { "Authorization": "Bearer ${CUT0_LANE_TOKEN}" }
    }
  }
}
```

`cut0://skill` (the same text as [skills/cut0/SKILL.md](../../skills/cut0/SKILL.md)) is a short page on how to
work with cut0. How to start a session, follow the owner's precedents, search, propose and ask the owner are parts of their
own ([skills/cut0/PARTS.md](../../skills/cut0/PARTS.md)), read when they are needed: `cut0://skill/parts` lists them.

## Connect any other MCP client

The server speaks MCP over Streamable HTTP at `POST /mcp`, with the token as a bearer token. See
[MCP server](../reference/mcp.md) for the revisions it accepts. The same tools are on the JSON
API at `POST /api/tools/<name>`, which the command line uses.
