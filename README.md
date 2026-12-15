# ConsequenceOS: Safe Rovo Actions

**No receipt, no action.**

**Change control for AI agents in Jira.** Routine work flows. Risky changes need a second person. Every change is provable.

Engineering teams want AI agents moving Jira work: Rovo agents, and coding agents such as Claude Code, Copilot or Cursor connected through the Atlassian MCP server. At a regulated company, every change still has to answer the auditor's questions. Who approved it? Was it someone other than the person who asked? Was it exactly this change? Agents make those questions harder, because an agent can close the Highest-priority bug that blocks Friday's release and nobody approved anything.

Safe Rovo Actions answers those questions inside Jira:

- **Routine work flows.** Comments, starting work, and closing low-risk issues go straight through, with nobody interrupted.
- **Risky changes need a second person.** Closing high-priority work, or work that blocks open issues, is linked to an open incident, or is in a release due this week, waits for a project administrator. The person who asked can never approve their own request.
- **Every change is provable.** The risk is judged from facts the app reads from Jira, never from what the agent claims. Jira changes only with a signed, single-use receipt for exactly that action. The action is refused if the issue changed after approval. Every decision is in an audit log you can open in Jira.

**Category:** Apps for Software Teams.
**Persona:** an engineering or release lead at a regulated company, for example a fintech preparing for a SOC 2 audit. They want agents doing the routine Jira work and need to show who approved the rest.

**Runs entirely on Atlassian.** There is no external server and no data leaves Atlassian. Every installation's approvals, receipts, audit log and signing key are kept in its own Forge storage. Install it and it works; there's nothing to configure.

## What happens

| Agent asks to… | Jira context | Decision |
|---|---|---|
| Add a comment | any | Goes through |
| Move an issue to In Progress | any | Goes through |
| Close a Medium bug | nothing depends on it | Goes through |
| Close a **Highest/High** priority issue | read from Jira | Held for approval |
| Close an issue that **blocks open issues** | read from Jira | Held for approval |
| Close an issue **linked to an open incident** | read from Jira | Held for approval |
| Close an issue whose **fix version is due within 7 days** | read from Jira | Held for approval |

The rules are in [`src/engine/jira-policy.js`](src/engine/jira-policy.js), and every rule is covered by [`test/policy.test.js`](test/policy.test.js). Anything no rule covers waits for a person.

## How it works

1. Rovo, or an external agent through the app's MCP tools, invokes a typed Forge action (`transition-jira-issue`, `add-jira-comment`).
2. The action reads the issue from Jira and binds the facts (priority, blocking links, open incidents, release countdown, target status category) into the exact arguments. The agent supplies only the issue key and the target status.
3. The policy allows the change, holds it for a person, or denies it.
4. A held change appears in the **ConsequenceOS approvals** panel on the issue, and on the **Agent change control** page. A project administrator sees who asked, the exact change and why it was held. The requester can't approve their own request.
5. After approval, the approver presses **Run approved action**, or the requester asks again. The app issues a signed receipt for exactly those arguments, valid once, for five minutes.
6. The executor, the only code that changes Jira, verifies and uses up the receipt. It then re-reads the issue and refuses if any approved fact has changed. Only then does it call Jira.
7. Every step is written to the audit log: held, approved or rejected, executed or refused. The log shows who asked, who decided, the rule and the receipt.

See [the architecture](docs/ARCHITECTURE.md) for the sequence and the trust boundaries.

## Use it from any agent

The `rovo:mcp` module exposes both actions as MCP tools through the Atlassian MCP server. A coding agent working in a developer's editor goes through the same policy, approval panel and receipts as Rovo, with no separate integration. A team doesn't have to trust each agent's judgment about what is safe, because the decision and its proof sit in Jira.

## What was built for Codegeist

The design comes from [ConsequenceOS](https://github.com/Matutozi/Consequence-OS), our open-source execution-control engine, which existed before this submission. It contributed the rule semantics, the approval lifecycle, and exact-argument, single-use receipts. Everything in this repository was built during the submission period, for Forge:

- the Forge app: the Rovo agent, the typed actions, the MCP tools, and Jira execution;
- a Forge-native implementation of the policy, approvals, receipts and audit log, on per-installation Forge storage;
- Jira context: facts read from Jira, bound into the arguments, and re-checked at execution;
- the in-Jira experience: a UI Kit issue panel and global page with approvals and the audit log, a project-administrator permission check, self-approval refusal, and running an approved change from the panel;
- the Jira change-control policy and its tests.

## Repository structure

```text
manifest.yml                 Forge modules and permissions (no external egress)
src/actions.js               Rovo actions: build exact arguments with Jira context
src/jira-context.js          Facts read from Jira, risk reasons, drift detection
src/jira-executor.js         The only code that changes Jira, with the drift check
src/engine/policy.js         Rule evaluation (first match wins, fails safe)
src/engine/jira-policy.js    The Jira change-control policy
src/engine/approvals.js      Held changes: one decision, one use, no self-approval
src/engine/receipts.js       Signed, exact-argument, single-use receipts
src/engine/audit.js          The audit log
src/engine/guard.js          Policy -> approval -> receipt -> executor
src/kvs-store.js             Per-installation Forge storage
src/approvals.js             Panel backend: permissions, approve, run, audit
src/frontend/index.jsx       UI Kit issue panel and change-control page
src/index.js                 Forge functions, resolver and Jira REST calls
test/                        Unit, policy, adversarial and end-to-end tests
docs/                        Architecture, security, deployment, judge guide, submission copy, video script
```

## Local checks

```bash
npm install
npm run check      # Forge manifest schema + all tests
npx forge lint     # needs forge login
```

The tests run the whole app on in-memory storage and an in-memory Jira. [`test/end-to-end.test.js`](test/end-to-end.test.js) follows the demo journey: routine work flows, risky work waits, a second person approves, the change runs once, a changed issue is refused, and two sites never see each other.

## Deployment

See [the deployment guide](docs/DEPLOYMENT.md): `forge login`, `forge register`, `forge deploy`, `forge install`, then enable sharing to get the judge installation link. There is no server to host and no variables to set.

## Security

The executor refuses to change Jira without a valid, unused receipt for exactly that change, or when the issue has changed since approval. See [the security model](docs/SECURITY.md) for guarantees, trust boundaries and limitations.

## Judge testing

See [the judge testing guide](docs/JUDGE_TESTING.md). It needs two Jira users, because the person who asks for a change can't approve it.

## License

Apache-2.0, matching the core ConsequenceOS project.
