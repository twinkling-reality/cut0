# Connect an agent

Every agent works as a lane, and the lane comes from its token. The lead's token, minted at first
start into the data folder's `lead.token`, mints and revokes lane tokens.

## Tell the agent to use cut0

The short way, for any agent that runs commands on this Mac. In the folder of your film, say to it:

> Use cut0 for this film.

The agent runs `node bin/cut0.mjs use` from that folder and gives you one line with a link. The page it
opens lists all that cut0 would do there, each with a tick that you can take off:

- **Hear this chat**: the chat gets a key of its own, and Claude Code gets the lines that let it [hear cut0
  by itself](agents-hear-by-themselves.md).
- **Show the versions it saves in this folder**: [the folder is followed](work-folders.md), read only.
- **Read in the footage in ...**: one line for each folder of clips found there, with how many, how long and
  how large, and how long cut0 will be busy with it once this Mac has read in some footage before. A folder of
  mostly pictures says so, and a large one has no tick until you give it one.

Return says yes to what is ticked, `N` says no, Esc leaves it for later. Nothing is on before that press,
and no agent can press it for you. The chat goes on by itself after it: there is no path to type, no line
to paste and nothing to restart. What you left out, a no, and footage you took out of the film again are
remembered: the agent is told so, and asks again only when you tell it to.

What an edit made is never asked for, wherever it lies in the folder: renders, exports, the pictures of an
animation, contact sheets, rendered pieces, the movies of versions. How cut0 tells them is in [the command's
page](../reference/cli.md#what-counts-as-footage). Where nothing is left that is sure to be footage, the page
asks about the rest and says how to add some: tell the agent which folder it is in, or choose it yourself in
Settings, Footage.

When the chat later uses clips from a folder that cut0 has not read in, or saves versions in one that it
does not follow, it gives you a link to the same page with only that on it, once.

If the agent does not know where cut0 is, say it once: "Use cut0 for this film, it is in <the folder you
cloned it into>", or give it the address of the repository.

Two things stay yours. A browser that has never been signed in asks you to sign in once: press Sign in on the
page, then Allow in the window your Mac shows. The agent never does that for you. And cut0 has to run: the agent can
start it, or gives you the one line that does.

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

An agent can also ask for still pictures for its own eyes (`look_at_frames`). Those go to whoever runs its
model, so that is another switch, Send still pictures to agents (`share.frames`), off until you turn it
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

## Connect a chat from the board

In Settings, under Connections, Chats, choose Connect a chat and press Return, or press A from any
chat. cut0 connects a chat to the open film and shows the same `claude mcp add` line once. Return
copies it. Paste it in Terminal, in the chat's folder, then restart the chat.

The line holds the chat's token. The board keeps it in memory only, on the screen and nowhere else:
it is gone when you press Esc, choose another row, leave Settings or load the page again, and by
itself once the chat has called. If you lost it, choose the chat, press Return and pick Connect
again: that makes a new line, and the old one stops working. What you copied stays on the clipboard
until you copy something else.

The chats are named Chat 1, Chat 2 and so on (the lanes `chat-1`, `chat-2`), or by the title of their
work. The list holds every chat with a token that works only in the open film, so one connected with
`cut0 connect --project` is in it too, and every chat that hears of all films. Each says one of four things:

- **Not heard from yet**: no call has come with its token since it was connected.
- **Heard 3 min ago**: when its last call came.
- **Key refused, connect again**: it calls with a token that has ended (below).
- **Old key refused**: it was connected again and its newest call came with the token before. Paste the
  new line if you have not, then restart the chat.

To disconnect one, choose it, press Return and pick Disconnect. Its token ends, and so do those of
the lanes it minted. cut0 shows the `claude mcp remove` line, to paste in the same folder.

While a chat calls with a token that has ended, Connections says Fault and Chats says Refused in the
list on the left, and that chat stands first.

### What a chat hears of

Each chat says under Hears of which films it is told of: the film's name, or All films.

A chat connected to a film hears of that film alone. Whatever it reads, lists, searches or asks, no title, count, clip,
person, folder or record of another film is in the answer, and it is not told that there are others: a film it names
and does not hear of is answered as one that does not exist. A chat you gave work in a second film
hears of both. A rule you set for a brand, for yourself or for all your films still reaches it, without
the film it was first made in.

A chat made for no film, by `cut0 connect` with no `--project`, hears of all of them, and the command says so. Where
there is one film alone, the command connects it to that one.

To change it, choose the chat, press Return, and at Hears of pick This film or All films. The chat keeps its key, so there
is nothing to paste again. With This film, the agents it connected itself are kept to the film too. What it read before stays in the chat.

A Claude Code chat that cut0 only reads, from a folder followed under Connections, has no token, so
there is nothing to disconnect: turn its folder off instead. A chat connected to another film is
disconnected in that film's Settings.

These are owner actions, `connect`, `disconnect` and `chat_hears`
(see [Owner actions](../reference/owner-actions.md)); `connect` can also name a scene, a role and a title.
What they do is kept as the owner's: the token, and its end, name the owner's event, and the lead has
no part in it.

## A chat whose key is refused

A chat goes on calling with a token that was revoked or has expired when its folder still holds the
old line. Every such call gets 401 with the same words as a token cut0 never made, so the chat cannot
tell which it is. cut0 counts them for the owner: per chat how many and when the last one came,
without the token or any part of it. The chat is then marked Key refused under Connections.

To fix it, choose the chat, press Return and pick Connect again. cut0 ends the token it had, if one
still worked, makes a new one for the same lane with the same scopes, budget, scene, role and title,
and shows one line that takes the old entry out of the folder and adds the new one:

```sh
claude mcp remove --scope local cut0; claude mcp add --transport http --scope local cut0 http://127.0.0.1:4756/mcp --header "Authorization: Bearer <token>"
```

To let the chat go instead, pick Disconnect: the count is put away, and cut0 shows the line that takes
cut0 out of the folder. Calls with a token cut0 never made are only counted, all together.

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

The line of `connect` and of Connect a chat sets this up when you answer `y`. **A chat connected before that
needs one line, once**, in a terminal in its folder, with its own name in place of `chat-1`:

```sh
node <the cut0 folder>/bin/cut0.mjs hooks add chat-1 --tools
```

Then restart the chat. cut0 keeps a chat's key only while its hooks are on. If they never were, it says so:
then choose the chat in Settings, pick Connect again and paste the line that shows.

An agent whose program takes an address only keeps the address, and connects again in its own way.

## Mint a lane token

```sh
node bin/cut0.mjs token mint --lane editor --data ../cut0-data
```

The token is printed once. The daemon stores only its hash. A lane has one live token: to replace
it, revoke it first (`token revoke --lane editor`), then mint again.

Options:

- `--scopes read,propose,post,export` sets what the lane may do. These four are the default:
  with them a lane cannot ingest, relay the owner's words or mint tokens. The lead's token adds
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

`cut0://skill` (the same text as [skills/cut0/SKILL.md](../../skills/cut0/SKILL.md)) says more on
how to start a session, follow the owner's precedents, search, propose and ask the owner.

## Connect any other MCP client

The server speaks MCP over Streamable HTTP at `POST /mcp`, with the token as a bearer token. See
[MCP server](../reference/mcp.md) for the revisions it accepts. The same tools are on the JSON
API at `POST /api/tools/<name>`, which the command line uses.
