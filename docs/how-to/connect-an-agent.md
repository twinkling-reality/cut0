# Connect an agent

Every agent works as a lane, and the lane comes from its token. The lead's token, minted at first
start into the data folder's `lead.token`, mints and revokes lane tokens.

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

## Connect Claude Code

Put the token in `CUT0_LANE_TOKEN` and add the server to `.mcp.json`:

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

Point the agent at `cut0://skill` (the same text as
[skills/cut0/SKILL.md](../../skills/cut0/SKILL.md)). It says how to start a session, follow the
owner's precedents, search, propose and ask the owner.

## Connect any other MCP client

The server speaks MCP over Streamable HTTP at `POST /mcp`, with the token as a bearer token. See
[MCP server](../reference/mcp.md) for the revisions it accepts. The same tools are on the JSON
API at `POST /api/tools/<name>`, which the command line uses.
