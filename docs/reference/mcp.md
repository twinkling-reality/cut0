# MCP server

cut0 is an MCP server over Streamable HTTP at `POST http://127.0.0.1:<port>/mcp`. The caller's
lane and scopes come from its bearer token. Replies are JSON only.

## Protocol revisions

- **2026-07-28** first: every request carries its version, client and capabilities in `_meta`,
  mirrored in the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers. There is no
  session and no `initialize`. `server/discover` lists the supported revisions.
- **2025-11-25** and earlier (2025-06-18, 2025-03-26): the client sends `initialize`, and every
  later request is answered statelessly in its revision.

The same tools are on the JSON API at `POST /api/tools/<name>`, with the same token.

## Tools

| Tool | Scope | What it does |
| --- | --- | --- |
| `find` | read | Searches the project memory: words, several phrasings of one question, topics, or a `type` to list records. |
| `read` | read | Reads one `cut0://` address. |
| `brief` | read | The standing precedents for a part and its topics, and what a lane needs to start on it. |
| `board_inbox` | read | The owner's answers, verdicts and rulings since a cursor. A ruling of class P says only that the owner ruled, until the owner shares class P. Event numbers and record ids are not secret: what is withheld is a private ruling's content. |
| `lane_resume` | read | The lane's last checkpoint, its posts, and what the owner said since its cursor. |
| `frame_lookup` | read | Finds the clip, source time and frame a picture shows, how sure, and where the film uses it. |
| `preview` | read | Makes a short MP4 for the owner; the agent gets its id and what it does not show. |
| `propose` | propose | Adds claims and story records. They land together or not at all. |
| `board_post` | post | Posts a preview, comparison, decision, recipe or document to the owner's board. |
| `lane_checkpoint` | post | Saves where the lane is. |
| `export_fcpxml` | export | Writes ranges in order as an FCPXML 1.14 file. `dry_run: true` checks everything and writes nothing. An export that breaks a standing no is refused, naming the no by id; a run's exports past its agreed versions are refused, and so is one that plays what a version the run made already plays. A field it does not know, at the top or on a range, is refused (422, code `unknown-field`), never ignored: a range is a claim id, an observation id, a range address or `{"asset", "in", "out"}`. A split edit (sound and picture cut at different times, as in a J-cut or an L-cut) cannot be exported. |
| `ingest` | ingest | Ingests a folder, or queues failed jobs again. The lead's. |
| `relay` | relay | Relays the owner's words from a chat, labelled relayed. The lead's. |

`tools/list` shows a token only the tools its scopes allow. The tools of the read scope carry
`readOnlyHint`. A refused call says which field to fix and how; a 429 means the lane's budget for
the minute or hour is spent.

## Addresses

`read` takes these `cut0://` addresses. The common ones are also MCP resource templates.

| Address | What it holds |
| --- | --- |
| `cut0://projects` | Every project. |
| `cut0://project/<id>` | A project: assets, ingest progress, exports, open decisions. |
| `cut0://asset/<id>` | An asset: probe, observations, moments, claims. |
| `cut0://range/<asset>/<in>-<out>` | What was measured and claimed in a range of exact seconds: loudness, motion, held frames, sound, Vision, moments, speech, claims and owner words. |
| `cut0://observation/<id>` | One observation with its full series. |
| `cut0://claim/<id>` | One claim with the owner's verdicts. |
| `cut0://post/<id>` | One post on the board. |
| `cut0://run/<id>`, `cut0://export/<id>` | One extractor run, one export. |
| `cut0://decision/<id>` | A decision put to the owner, its options and status. A ruling of class P reads as withheld, with its status, until the owner shares class P. |
| `cut0://precedent/<id>` | One precedent, with its scope, words and sources. |
| `cut0://precedents/<project>`, `cut0://precedents/<project>/<part>` | The owner's precedents, live ones first, with how often each was pushed, followed, edited and overridden. |
| `cut0://story/<project>`, `cut0://story/<project>/<part>` | The parts in film order, each with its choices and their options, who made each and its preview. Reasons are withheld until the owner picks or looks first. |
| `cut0://checks/<project>` | The owner's checks: measurable rules run on proposals of ranges and on exports. |
| `cut0://branch/<id>` | A version of a part: its ranges in order, parent and rationale. |
| `cut0://concept/<id>`, `cut0://concepts` | Editing concepts: definition, aliases, broader and related ones, Final Cut Pro steps, examples. |
| `cut0://step/<id>`, `cut0://guide/<id>` | A step of the build log, a guide. |
| `cut0://vocabulary` | The owner's feeling words, topic names, part names, and concept names and aliases, for `find` phrasings. |
| `cut0://levels/<project>` | Where a work sits: its identity, outlet and person records, arcs, series, open setups, checks, overrides and conflicts. |
| `cut0://identities`, `cut0://identity/<id>`, `cut0://outlet/<id>` | Identities (brands) and their outlets. |
| `cut0://bible/<identity>` | An identity's bible as read-only Markdown. |
| `cut0://skills` | What the owner has met, been guided through, done unaided and explained. |
| `cut0://roles`, `cut0://role/<role>` | The agent roles cut0 knows, and one role's mark, works, pushed precedents and changed records. |
| `cut0://arc/<id>`, `cut0://series/<id>`, `cut0://setup/<id>`, `cut0://payoff/<id>` | Story structure across works. |
| `cut0://fact/<id>`, `cut0://override/<id>`, `cut0://reference/<id>`, `cut0://lift/<id>`, `cut0://conflict/<id>` | Platform facts, overrides, references, lift proposals and conflicts. |
| `cut0://md/<project>/brief`, `/precedents`, `/decisions`, `/bible`, `cut0://md/glossary` | Read-only Markdown views. |
| `cut0://skill` | How agents work with cut0 (the text of `skills/cut0/SKILL.md`). |

Ranges are exact seconds on an asset's own timebase.
A range read of a song also gives the beats, downbeats (a guess at the bar, to check before cutting on one), sections and music marks inside it.

## What an agent never receives

File paths, file names and held material never appear in anything an agent receives. A field
that would carry one comes as `[withheld: path]`. Class P records, such as transcript lines and
private story records, come only when the owner shares them. See
[The owner, agents and privacy](../explanation/security.md#data-classes).

A claim or observation asked for by its id, with `read` or in `export_fcpxml`, gets the same
answer from both. Class N is not found (404). A claim of a class the reader may not see is not
found, held or not; any other claim is refused as held (403) when it is about held media. An
observation is refused as held when the hold covers it. Outside a hold, an observation of an
unshared class P reads as withheld, with its id and range, and exports as that range with only its
id as the clip's note; inside a hold it is refused as held. A run (`cut0://run/<id>`) is refused as
held when its file is held whole, or when it measured what is held now: a music run whose silent
ranges do not cover the hold, or a speech run under any hold.
