# Connect an agent

Every agent works as a lane, and the lane comes from its token. The lead's token, minted at first
start into the data folder's `lead.token`, mints and revokes lane tokens.

## Mint a lane token

```sh
node bin/cut0.mjs token mint --lane editor --data ../cut0-data
```

The token is printed once. The daemon stores only its hash. A new token for a lane replaces the
lane's old one.

Options:

- `--scopes read,propose,post,export` sets what the lane may do. These four are the default:
  with them a lane cannot ingest, relay the owner's words or mint tokens. The lead's token adds
  `ingest`, `relay` and `tokens`. No token writes anything as the owner.
- `--model <name>` records the model the lane runs on, for the lane's profile in the activity log.
- `--role <job>` names the lane's role, for example `Sound` or `Picks`. Without it the role is the
  lane's name. Give a known role's name when the job is the same; `brief` lists the known roles.
- `--title <work>` is the title of the lane's work. The lane joins the team of the lane that
  minted it, and `--goal <team goal>` gives that team's goal.

Lanes named `run-...` are cut0's own Ask and Agent runs. A token for one is never minted by hand.

## Set a budget

The JSON API takes a budget with the mint (`POST /api/tokens` with the lead's token):

```json
{ "lane": "editor", "budget": { "calls_per_minute": 60, "posts_per_hour": 20, "claims_per_hour": 2000 } }
```

The defaults are 600 calls a minute, 120 posts an hour and 20,000 claims an hour. A count that is
not a whole number, such as `"none"`, counts as 0. A lane past its budget gets 429.

## Revoke a token

```sh
node bin/cut0.mjs token revoke --lane editor --data ../cut0-data
```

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
