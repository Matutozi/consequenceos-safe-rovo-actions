# ConsequenceOS Safe Rovo Actions

**An AI software factory in Jira where people stay in charge: a Rovo agent plans, triages,
delivers and cleans up, and every risky step waits for a person and goes on the record.**

A Forge app for Jira, built for Atlassian Codegeist 2026 (Apps for Software Teams). It brings
the [ConsequenceOS](https://github.com/Matutozi/Consequence-OS) model to Rovo agents. Before
an agent's action runs, a gate decides **allow**, **ask** or **deny**. "Ask" holds the action
until a Jira administrator approves that exact action. Every decision goes into a hash-chained
audit log that shows whether anyone has edited it.

The app runs entirely on Atlassian Forge, with no servers of its own.

## What it does

The app adds one Rovo agent, the **ConsequenceOS Factory**. It works across the Jira side of
the software lifecycle in four stages. Each action has a level and a consequence score from 0
to 100. The policy decides from those, not from the agent's wording:

- **Reads** are always allowed.
- **Irreversible** actions always wait for a person.
- **Reversible** changes run straight away up to score 50 and wait above it.

| Stage | Action | Level | Consequence score |
|---|---|---|---|
| Plan | Summarise open issues in a project | read | 0 |
| Plan | Create stories from a plan (up to 25) | reversible | 5 per story |
| Triage | Set priority and owner (me, unassigned or project default) | reversible | 5 per issue, +10 per issue raised to Highest, plus context |
| Deliver | Move issues to a status | reversible | 10 per issue, plus context |
| Deliver | Check whether a version is ready to release | read | 0 |
| Deliver | Release a version | reversible | 20, +10 per issue not done, +25 per open Highest bug |
| Clean up | Delete issues | irreversible | 50 + 10 per issue, plus context |
| Any | What is waiting for approval? | read | 0 |
| Any | Run my approved request | as the approved action | scored again, as the approved action |

Actions on existing issues take up to 25 issue keys at a time.

**Context** is what the issues are connected to, read from Jira as the user before the gate
decides. Each item adds points:

| Context | Points |
|---|---|
| Highest priority | +10 per issue |
| High priority | +5 per issue |
| Linked issues | +2 per link |
| Has subtasks | +5 per issue |
| In an active sprint | +5 per issue |
| Watched by 3 or more people | +3 per issue |

Some examples:

- **Moving issues.** Moving four plain tasks (40) runs straight away. Moving the same four
  when one is a Highest-priority bug with three links (56) waits for approval.
- **Planning.** A plan of 10 stories (50) is created at once. A plan of 12 (60) waits.
- **Releasing.** A clean version (20) ships at once. A version with three unfinished issues
  (50) is also released straight away. With four (60), or with any open Highest bug, it
  waits.

The approval page shows how each score was worked out, line by line. If the score rises after
approval (for example someone links more issues), the approval isn't used and the action is
held again. If any issue doesn't exist or the user can't see it, nothing is done.

When an action is held:

1. **Nothing runs yet.** The agent replies with a link to the **Agent approvals** page. If the
   action changes existing issues, those issues also get a comment saying an action is
   waiting.
2. **A Jira administrator decides.** On that page they see the exact action, the issue keys or
   story titles, the score and the reason, and approve or reject it.
3. **The user says *run my approved request*.** The agent runs exactly the arguments that were
   approved, so nothing has to be retyped. The request still passes the same gate: Jira is
   read again, the call is scored again, and the approval is used up. It runs once, within 30
   minutes. With several approved requests, the agent lists them and asks which one.
   Sending the original request again also works, but changing anything about it, even one
   issue key, makes it a new request.

The user can ask the agent *what is waiting for approval?* at any time. It answers with each
request's state: waiting, approved (ready to run), rejected, already run or expired. Only the
person who asked can run an approved request.

The **Agent approvals** page has two sections that only Jira administrators see:
- **The factory floor** has a card for each stage (Plan, Triage, Deliver, Clean up). Each
  card shows how many actions were allowed, held and denied, how many were approved, and the
  latest action with its score. It is built from the audit log alone.
- **The audit log** lists every decision and approval. It checks the whole hash chain and
  says either "Chain intact" or which entry was changed.

## Try it

**Before you start:**
- **a Jira Cloud site with Rovo**: a Standard, Premium or Enterprise plan, a trial of one, or a
  Forge demo site (`forge install --demo-site`). The **Free plan does not include Rovo**. The
  app still installs there and the Agent approvals page works, but there is no Ask Rovo to
  reach the agent.
- Jira administrator rights (needed to approve)

**Steps:**

1. **Install** the app with the [installation link](https://developer.atlassian.com/console/install/b7427b26-11f0-4c01-93f8-24387227ac8e?signature=AYABeOHtjY%2Bk8yvckl19R%2BdqoisAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBioJyrIyaqEQ6g8HYStlP0QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDFKcMsLLNQP2t0X8EwIBEIA7YinYpz2UPy9xs1GDg3fZZa67SjwUL%2FhDar2ebNpm729M7B2P3S7tAdbdwlhhrsfiM%2FkROwbnq2BZtxIAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHjT7RMF6KgNdhVOd8%2BtjsuAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM4dyFcnoWbXPBlAm2AgEQgDs0c9uaAQnfoVhkWczbbVwIr92EUHAWvy9%2BDZrkpX4yZFW8uHefIzbYnqwQfl3KXcJiBhpT%2FcfkRZyA5wAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAYFYp%2F9HKLCrLTSr00ebokgAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAytolOWugmnyF3J7EECARCAO%2BoRuP1nN%2BrLihhfOtv35QSl3fr4rzSk9s4Smy9PtOjIlO%2BTXDQUj8vg%2BYp3LkOWPd%2F364MYrVoKiovUAgAAAAAMAAAQAAAAAAAAAAAAAAAAAPqVEqnhAWpbo01wEnUl7ZH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKy6zCqoCArA5XUbZCRUH8gqHkbsDcnFgI62JuhPrDqnHTNGMuzvBjgrHRlwcW%2B%2Fm2lFOk%2BWJiQbbeQiqO5%2FUITvik%3D&product=jira). When the agent first
   acts, grant it access to Jira.
2. **Make a test project** with a few issues, for example key `SAFE`. Add a version, for
   example `v1.0`, and put some issues in it.
3. **Open Ask Rovo** in Jira and choose the agent **ConsequenceOS Factory**. Then try each
   stage:
   - **Plan:** *Plan a login feature as 4 stories in SAFE*. They are created at once
     (score 20). Ask for 12 stories and the request is held (score 60).
   - **Triage:** *Set SAFE-1 and SAFE-2 to High and assign them to me*. This is allowed.
     *Raise SAFE-1 to SAFE-4 to Highest* is held, because raising four issues to Highest
     scores 60 or more.
   - **Deliver:** *Move SAFE-1 to In Progress* is allowed. *Move SAFE-1, SAFE-2, SAFE-3,
     SAFE-4, SAFE-5, SAFE-6 to Done* is held. *Is v1.0 in SAFE ready to release?* reports
     what is unfinished and what releasing would score. *Release v1.0 in SAFE* is held if it
     scores above 50.
   - **Clean up:** *Delete SAFE-9* is always held. Use a throwaway issue for this one.
   - **Approvals:** *What is waiting for approval?*

   For a held action, open the link, approve it, then say *run my approved request* and it
   runs. Say it again and there is nothing to run, because each approval works once.
4. **Check the record.** Open **Apps → Agent approvals** to see the factory floor and the
   audit log.

With one account you approve your own requests. This is allowed so the app can be tried
alone, and the log marks each case as **self-approved**.

Rovo shows its own "Please review" box before an action that changes data. That box is
Rovo's, not the gate's. The gate adds four things on top of it:
- the policy
- a second person
- single-use approvals bound to the exact request
- the audit log

## How it is built

```
Rovo agent (ConsequenceOS Factory) ──> Rovo action handler (src/index.ts)
                 │  who is asking: Forge principal == Rovo context
                 │  context: issue facts read from Jira as the user
                 ▼
               Decider.decide(call)  ── LocalDecider (src/gate/local-decider.ts)
                 │   catalog: level + score       src/app-config.ts
                 │   policy: first matching rule  src/gate/policy.ts
                 │   approvals: single use        src/gate/approvals.ts
                 │   audit log: hash chain        src/gate/audit.ts
                 ▼
               allow → run as the user in Jira (src/forge/jira.ts)
               ask   → reply with the approval link, comment on existing issues
               deny  → reply with the reason

Agent approvals page (jira:globalPage, UI Kit)
  src/frontend/approvals.tsx → resolver src/forge/approval-resolver.ts
                             → src/approval-page/service.ts
                               (factory floor: src/approval-page/factory-floor.ts)
```

- **The gate is plain TypeScript.** It lives under `src/gate`, `src/actions` and
  `src/approval-page`, with no Forge imports, so it is unit tested without Forge. Forge code
  (`src/forge`, `src/index.ts`, `src/frontend`) wraps it.
- **Everything uses one `Decider` interface.** Handlers and the page depend on it, not on a
  particular implementation. `LocalDecider` runs everything inside Forge. A remote
  `EngineDecider` for the Go engine could replace it, but no part of the app needs one.
- **It fails closed everywhere.** An unknown action, arguments that don't match their hash, a
  storage error or a failed audit write all give "deny".
- **Storage is Forge key-value storage** (`@forge/kvs`). Its `FAIL_IF_EXISTS` writes make
  "use an approval", "decide" and "append to the log" atomic.

### Mapping from the ConsequenceOS engine

This app is built from [ConsequenceOS](https://github.com/Matutozi/Consequence-OS), a
standalone gate for agent tool calls in Go, started on 2 Nov 2026, before this app. The app ports the
engine's model to TypeScript so that it runs inside Forge. It does not call the engine.

| Engine (Go) | This app (TypeScript on Forge) |
|---|---|
| Transport adapters | Rovo action handlers |
| `gate.Request` | `ActionCall`: actor, action, canonical args, args hash |
| `gate.Decide` | `Decider.decide` |
| Policy rules, first match | `policy.ts` |
| Tool levels and consequence score | Catalog in `app-config.ts` |
| Approval bound to agent + tool + args hash | Approval bound to person + action + args hash |
| Atomic single use, expiry | `createIfAbsent` on a "used" record; 30-minute validity |
| Hash-chained audit log and verify | `audit.ts`, with the check shown on the approvals page |
| Signed receipts, checked by the system that runs the action | Done in the ConsequenceOS engine; not in this app (see [THREAT_MODEL.md](THREAT_MODEL.md)) |

### Permissions

| Scope | Why |
|---|---|
| `read:jira-work` | Read issues, their context, transitions, project issue types and versions; check whether the viewer is a Jira administrator |
| `write:jira-work` | Create stories; set priority and assignee; move and delete issues; comment on held ones. All as the user |
| `manage:jira-project` | Mark a version as released. Jira also requires the user to be a project or Jira administrator |
| `storage:app` | Approvals and the audit log |

The app does not ask for `read:jira-user`. That is why triage assigns only to "me",
"unassigned" or the project default, and never looks people up by name.

## Develop

Requires Node.js 22.12 or later and the Forge CLI (installed as a dev dependency).

```bash
npm install
npm run check        # type check, Forge manifest schema check, unit tests
npx forge login      # once, with an Atlassian API token
npx forge deploy -e development
npx forge install --environment development --site <your-site>.atlassian.net --product jira
```

To change what needs approval, edit `CATALOG` and `POLICY` in `src/app-config.ts`.

The tests cover:
- policy matching
- argument hashing (key order doesn't change the hash)
- single use (of two retries, only one succeeds)
- expiry
- fail closed on storage errors
- audit chain verification (edited, re-hashed and deleted entries are detected)
- concurrent appends and the approval page's rules
- each action's input checks, scoring and replies (stories, triage, release, moves, deletes)
- the factory floor's counts per stage

## Security

See [THREAT_MODEL.md](THREAT_MODEL.md) for what the app defends against and what it doesn't.

## License

Apache-2.0
