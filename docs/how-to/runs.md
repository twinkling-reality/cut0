# Start Ask and Agent runs

The owner asks in plain words, and cut0 runs an agent with cut0's tools only. All of these routes
are owner routes: they need the owner's session and come from the board's own origin. See
[Runs](../reference/runs.md) for how the agent is started and what it may call.

## Ask

```text
POST /api/owner/run
{ "mode": "ask", "project": "demo", "text": "Which clip has the sunset?" }
```

The answer comes in one line, with a short clip of the owner's own footage when one shows it.
Nothing changes.

## Agent

```text
POST /api/owner/run
{ "mode": "agent", "project": "demo", "text": "Make the opening slower" }
```

Both modes also take, optionally, `range` (an asset or a range of one, as
`"cut0://range/<asset>/<in>-<out>"` or `{"asset", "in", "out"}`), `model`, `team`, which joins
the team of an earlier run of the same request, and `scene` or `thread`, the one scene or thread of
the story the run works on. The reply is 202 with the run's id, agent, team
and title.

An Agent run plans first. The agent may only look, and replies with at most two lines in Final
Cut Pro's own words: what moves, and which clips. cut0 adds how long it usually takes. Nothing
changes until the owner answers:

- `POST /api/owner/run/go {"run", "plan"?, "versions"?}` agrees to the plan, or to the owner's own
  words in `plan`, and starts the change; `versions` sets how many versions it may export.
- `POST /api/owner/run/decline {"run"}` (or `POST /api/owner/run/stop {"run"}` while waiting) says
  no to a waiting plan and writes a `run_decision` event.
- `POST /api/owner/run/stop {"run"}` stops a run that is going.
- `POST /api/owner/run/pick {"run", "version"}` picks one of two versions and returns its reason.

The change arrives as a new timeline version: an FCPXML file that opens as a new project in Final
Cut Pro, never an edit to the open one. It ends in one done line naming the control and the
value, with its reason kept behind it. When the change needs the owner's call, the agent exports
two versions named by technique, and its answer and the reason of each are marked "hidden until
you pick" until the owner picks one, or sees them first with `{"op": "reveal", "project":
"<project>", "choice": "run:<run>"}` (an owner op, with the session alone).

## Go against a no for one run

When a plan goes against one of your standing noes, its view lists it in `plan.rulings`, and a no
cut0 holds comes with the action that would allow it. Agreeing to the plan does not: the version
that breaks the no is refused. To let this run make it:

```text
POST /api/owner/begin  {"ops": [{"op": "allow", "ruling": "t12", "run": "run-4"}]}
POST /api/owner/finish {"challenge", "events"}
```

then agree to the plan with `run/go`. The no still stands for every other run. To lift it for good,
send `{"op": "allow", "ruling": "t12", "for": "good"}` instead: it is recorded as a reversal of the
no.

## What a run costs

A run goes on your own account: the Claude account you are signed in to with the agent program, or your
Fireworks account when the project's runs go there. cut0 pays for nothing. One run, its plan and its
change together, stops at 5 dollars until you set another limit. On a plan with no bill for each run,
the dollars are what it would have cost.

- Before you start one, `GET /api/board/run-cost?project=demo` says which account, which program and
  which limit, and what your runs really cost so far: how many, the middle one and the highest. The
  reply to a started run says the same in `paid` and in its `line`, and a waiting plan says in
  `plan.paid` what it cost and what is left for the change. Each has one line for a person in `short`.
  On the film it stands over the ask box as soon as Tab turns it to cut0's own agent: "Claude answers,
  on your account, at most $5".
- To set the limit of a project, in whole dollars from 1 to 100: Settings, Runs, "Most a run may cost",
  which shows what your runs really cost beside it, or

  ```text
  {"op": "setting", "project": "demo", "name": "run.cost_max_usd", "value": 10}
  ```

- For one run alone, give `"cost_max_usd": 10` when you start it, or when you agree to its plan. Once you
  have a passkey, a limit above the saved one needs it, so it goes with the plan or with asking again.

A run its limit ends keeps the versions it made, and its line says what it cost and what it was allowed.
It cannot go on from where it stopped. To have the rest, ask again with a higher limit: the run's
`again.op` is that act, in the same team or talk. An Agent
run then plans once more. On the film, press `/` at the part it was about: `1` there is "Ask again" with
the higher limit. A plan that used up its limit has "Go ahead" with a higher one.

The 5 dollars are a choice, not a measurement: set your own once you see what your runs cost. cut0 goes
by what the agent program itself reports at the end of a plan or a change. A plan that does not say what
it cost counts as the whole limit, and a run you stop says that its cost is not known. cut0 gives the
program the limit, and how closely a run keeps to it is up to the program: one that does not know
`--max-budget-usd` can spend past it until it reports or until its time is up.

## How many versions a run makes

A plan says how many versions it will make, shown as `plan.versions`; one when it says none.
Changing the plan's words keeps that number. To change the number, give it when you agree:

```text
POST /api/owner/run/go {"run": "run-4", "versions": 2}
```

It is a whole number up to the setting `run.versions_max`, which caps every run of the project (4
by default):

```text
{"op": "setting", "project": "demo", "name": "run.versions_max", "value": 2}
```

## With a passkey enrolled

The yes, the decline of a waiting plan, and the pick are owner events (`run_decision`). Without a
passkey, `run/go`, `run/decline` (and `run/stop` on a waiting plan), and `run/pick` write them with
the session. Once a passkey is enrolled, those routes are refused (401, `passkey-required`). The
board sends `{"op": "run_go", "run", "plan"?}`, `{"op": "run_decline", "run"}`, or
`{"op": "run_pick", "run", "version"}` through `POST /api/owner/begin`, signs the challenge with
the passkey, and the reply of `POST /api/owner/finish` carries what the run did in `runs`.
Starting a run (`POST /api/owner/run`), holding a waiting plan (`POST /api/owner/run/hold`), and
stopping a running run (`POST /api/owner/run/stop` while live) stay session actions: starting a run
spends money up to its limit only, writes nothing to the log of record, and the owner sees and can stop it.

## Follow a run

- `GET /api/board/runs` lists runs (`?project`, `?team`, `?asset` or `?record` for the runs that
  touched one), each with its agent, team, title, status, what it is doing and what it needs from
  the owner (`plan` or `pick`).
- `GET /api/board/runs/<run>?after=<id>` gives a run's plan, reply, new version and the steps after
  a given one, for polling, and `work`: the whole record of what it read and searched, what it
  changed, on which media and time ranges, and the reasons it gave.
- Each run's `served` says in plain words where its model calls went and which model served them,
  such as `"Anthropic, model claude-sonnet-5-5"`.

One phase runs at a time. Ask runs and plans stop after 5 minutes, making a change after 15.

## Keep runs on one provider

The owner setting `run.provider` is per project: `"anthropic"` or `"any"`, `"any"` by default.
With `"anthropic"`, a run whose model calls would go elsewhere is refused before it starts (409),
and one whose first event says so is ended.

## Send a project's runs through Fireworks

Runs go to Anthropic unless the owner routes a project through Fireworks (Nexus Auto).

1. Put the Fireworks key in a file named `fireworks.key` in cut0's key folder (see
   [Data and key folders](../reference/files.md#key-folder)), readable by you alone: create it
   with an editor, paste the key, save, then `chmod 600 fireworks.key` in that folder. Never type
   the key on a command line, where the shell history keeps it, and prefer the file to the
   `CUT0_FIREWORKS_KEY` variable, which the process listing shows while cut0 runs. Then start cut0
   again.
2. Make sure the project shares no transcript lines or private records: `share.speech` and
   `share.private` off, and `run.provider` not `"anthropic"`.
3. Set `run.route` to `"fireworks"` for the project with the `setting` op.

Each run then starts "through Fireworks", with the model `auto` unless the request names one, and
its `served` names the models that served it, such as `"Fireworks, GLM 5.3"`. It reads class D
alone; what it carries of Anthropic's credentials is in
[Credentials on the Fireworks route](../reference/runs.md#credentials-on-the-fireworks-route). A run
that cannot take the route (no usable key, the key file unreadable or readable by others, sharing
on, `run.provider` `"anthropic"`, managed settings that send calls elsewhere or supply a credential
the route rules out) is refused before it starts,
with the fix. A run planned before the project went on the route is refused at the yes: start it
again so it plans on Fireworks. Only Fireworks-hosted models serve a routed run, so a run that ends
failed because the route could not serve a turn is run again, or run on the default route. Set
`run.route` back to `"anthropic"` to return to the default.
