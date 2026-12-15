# Owner actions and settings

Only the owner writes verdicts, settings, holds, precedents, checks, passkeys and their own words.
The database refuses these kinds from anyone else.

Every owner action takes two requests from the board page: `POST /api/owner/begin` with
`{"ops": [...]}` (1 to 50 actions, each an object with `op`) returns the events and a challenge,
and `POST /api/owner/finish` writes them. See [HTTP API](http-api.md#owner-routes-post-board-origin-session).
A refused action says which field to fix.

## Ops

| Op | What it writes |
| --- | --- |
| `verdict` | Accept, reject, pick or edit a claim, for example `{"op": "verdict", "target": "c12", "verdict": "accept"}`. |
| `words` | The owner's own words about a subject. |
| `answer`, `comment` | An answer to a post, or a comment on one. |
| `confirm` | Confirm an answer a lane relayed from chat, as the owner's own answer with the same words. |
| `setting` | A project setting (below). |
| `hold`, `release` | Hold a file or a range, or release it. A release by asset clears every hold on that file. |
| `precedent` | A pick, a no, a rule and the rest, in the owner's words, with its scope and status: on a `decision`, or on 2 to 200 versions of one part compared without one (`branches`). |
| `story_pick` | Pick one option of a choice in the story, for example `{"op": "story_pick", "project": "film", "choice": "versions:opening", "option": "b12"}`, with optional `text`, `rejected`, `level`, `lock` and `class`. It writes one precedent of kind `pick`, class P when asked for or when the decision, or a version compared, is class P. A choice picked already is refused until its pick is reversed, checked again as the pick is written, so a second pick of one choice in another begin is refused too. One batch picks a choice once, with `story_pick` or `precedent`. A pick among more than 200 versions is refused with the `precedent` op to use instead; a run's versions are picked with `run_pick`. |
| `reveal` | See the reasons of a choice in the story before picking, for example `{"op": "reveal", "project": "film", "choice": "versions:opening"}`. It records the choice and the options it holds, and those options' reasons show on the board. It needs the session alone, even once a passkey is enrolled. |
| `practice` | How a guide's step went for the owner. |
| `link` | A link from a record or a range to a concept. |
| `check` | A measurable rule made from a precedent, or a change to one. `asset` (optional) holds it for one clip's shots alone, for any measure but `export.duration`. A check made from a standing no refuses an export that breaks it. |
| `allow` | Go against a standing no: `{"op": "allow", "ruling": "t12", "run": "run-4"}` allows it for that run alone, while the run is planned or going, checked again as it is written (an `allow` event naming the run); `{"op": "allow", "ruling": "t12", "for": "good"}` lifts it for good, written as a `reversal` of the no (with optional `text`, the owner's words) marked `"allow": "good"`. A ruling that is not a standing no, both `run` and `for`, or neither, is refused. Agreeing to a plan never allows a no, and a relay never lifts one or gives again one lifted for good: only this action does. |
| `connector` | Turn a Claude Code folder on or off, or keep one session's full text. |
| `identity`, `outlet`, `place` | An identity (a brand), an outlet where it publishes, and where a work sits. A relay never replaces one the owner set, and never moves a work out from under an identity or outlet check: only this action does. |
| `lift`, `override` | Lift a precedent to a higher level, or set a rule aside in one work, with the owner's reason. A relayed override never sets aside an owner's pick, no or delegation, any standing no, or a check made from an owner's no or a standing no; a relayed override of an unlocked owner rule with no ruling behind it is accepted and only silences its warning in that work. |
| `arc`, `series`, `setup`, `payoff` | Story structure across works. |
| `reference`, `fact` | A reference with its reason and whether AI made it; a platform fact with its source and date. |
| `role_merge` | Merge one agent role into another. Both histories stay. |
| `passkey` | `authorise` a second passkey, make new recovery `codes`, or `remove` one. |
| `run_go`, `run_pick` | Agree to a run's plan, or pick one of its two versions, once a passkey is enrolled. `run_go` takes `versions`, how many versions the run may export (1 to `run.versions_max`). |

## Proof

Each owner event records its proof:

- `"session"`: written with the owner's session alone. This is the proof until a passkey is
  enrolled.
- `"passkey"`: signed by an enrolled passkey, with the credential and the assertion, so it can be
  checked against the enrolled key later. Once one passkey is enrolled, every owner action needs
  this, except `reveal`, which changes nothing agents act on.

## Settings

Settings are per project, written with the `setting` op.

| Setting | Values | Effect |
| --- | --- | --- |
| `share.speech` | `true`, `false` | Transcript lines (class P) reach agents. Off by default. |
| `share.private` | `true`, `false` | Private story records and other class P text reach agents. Off by default. |
| `run.provider` | `"anthropic"`, `"any"` | Whether a run may send model calls to a provider other than Anthropic. `"any"` by default. |
| `run.route` | `"anthropic"`, `"fireworks"` | Where a run sends its model calls: Anthropic, or Fireworks (Nexus Auto). `"anthropic"` by default. See [Runs](runs.md#route). |
| `run.versions_max` | a whole number, 1 to 10 | The most versions one run may export, whatever its plan says. 4 by default: the board shows up to four versions of a scene side by side. |

`run.route` `"fireworks"` and `share.speech` or `share.private` `true` are never on together for a
project: the second one set is refused (409, field `value`) with a fix naming the setting to turn
off, also when both are in one begin.

While cut0 has a Fireworks key, any owner action whose text carries it is refused (422, field
`text`) before anything is written, the same whatever part of the text held it: the event log
cannot be edited, so the key never reaches it.
