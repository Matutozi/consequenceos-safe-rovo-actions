# Devpost submission copy

Draft text for the Devpost form. **Before submitting, check every claim against the deployed app.** Everything below is built and tested locally, but none of it has run on a real Jira site yet.

## Project name

ConsequenceOS: Safe Rovo Actions

## Elevator pitch (200 characters max)

Change control for AI agents in Jira. Routine work flows, risky changes need a second person, and every change is provable with a signed, single-use receipt.

## Category

Apps for Software Teams

## Bonus categories

- Best Agents – Rovo/Assignable agents
- Best app with Atlassian MCP. Select only after demonstrating an external agent using the MCP tools on the deployed app.
- Runs on Atlassian. Select if Codegeist offers it: the app declares no external egress.
- Don't select Teamwork Graph: the app reads context through the Jira REST API.
- Don't select Marketplace unless a listing or review ticket exists.

## Inspiration

Teams want AI agents doing Jira work. Rovo agents triage and update issues, and coding agents like Claude Code and Copilot now reach Jira through the Atlassian MCP server. Most of that work is harmless, but some isn't. An agent that closes the Highest-priority bug blocking Friday's release has changed what the whole team believes is true, and nobody approved it.

At a regulated company this is also an audit problem. Frameworks like SOC 2 and ISO 27001 ask who approved a change, whether that was someone other than the requester, and whether it was exactly this change. Prompt guardrails can't answer those questions, because they rely on the agent behaving. We wanted an answer that holds even when the agent doesn't.

## What it does

Safe Rovo Actions is change control for AI agents in Jira.

- **Routine work flows.** Comments, starting work, and closing low-risk issues go straight through.
- **Risky changes need a second person.** Before an agent's move reaches policy, the app reads the issue from Jira: its priority, the open issues it blocks, open incidents linked to it, and whether its fix version ships within a week. Closing high-priority work, blocking work, incident-linked work, or work in an imminent release waits for a project administrator.
- **Approval happens in Jira.** A panel on the issue, and a change-control page, show who asked, the exact change, and why it was held. The requester can never approve their own request. The approver presses Approve, then Run approved action.
- **Every change is provable.** Jira changes only when the executor verifies a signed, single-use receipt for exactly that change. Before acting, it re-reads the issue and refuses if anything changed since approval. Every hold, decision and execution is in an audit log on the issue and on the site.
- **Any agent, one policy.** The same actions are exposed as MCP tools, so a coding agent in a developer's editor goes through the same policy, approval and receipts as Rovo.
- **Runs entirely on Atlassian.** No external server, no data leaving Atlassian, and nothing to configure. Each site's approvals, receipts, audit log and signing key are kept in its own Forge storage.

## How we built it

- **Forge app:** a Rovo agent, typed Rovo actions, a `rovo:mcp` module, and a UI Kit issue panel and global page with a resolver.
- **Jira context:** the action reads priority, issue links, linked incidents, fix versions and available transitions with app authority, and binds those facts into the exact arguments. The agent supplies only the issue key and target status.
- **A change-control engine inside Forge:** a rule evaluator that fails safe, an approval lifecycle (one decision, one use, no self-approval), HMAC-signed receipts bound to a canonical hash of the exact arguments, and an audit log. It's built on Forge key-value storage, using atomic `FAIL_IF_EXISTS` writes for single use, with a signing key generated for each installation on first use.
- **Enforcement:** the executor is the only code that changes Jira. It refuses without a valid, unused receipt for exactly this change, and refuses when the issue drifted since approval.
- **Tests:** 60 tests, including every policy rule, receipt tampering and replay, concurrent approvals, a fake Forge storage client, and the full demo journey end to end, including two sites that never see each other.

## Existing project disclosure

The design comes from ConsequenceOS, our open-source execution-control engine written in Go, which existed before October 27, 2026: its rule semantics, approval lifecycle, and exact-argument, single-use receipts. None of its code runs in this app. For Codegeist we built everything here: the Forge app and its Jira integration, a Forge-native implementation of the policy, approvals, receipts and audit log, the Jira context and drift check, the in-Jira approval and audit experience, and the Jira change-control policy.

## Challenges we ran into

- **Making the risk depend on Jira, not on the agent.** If the agent could describe the issue, it could describe it as harmless. So the app reads the facts itself, the receipt covers them, and the executor checks them again just before acting.
- **Single use without a database.** Forge storage has no row locks, so approval records are written once, and decisions, uses and receipt uses are separate create-if-absent markers. Of two people pressing Approve at the same moment, exactly one wins.
- **One app, many sites.** Our first version used a shared external server, and one site's approved change could have reached another site's Jira. Moving everything into per-installation Forge storage made that impossible by construction, and removed the server entirely.

## Accomplishments that we're proud of

- The same request gets different decisions depending on the state of the issue, with reasons a person can check.
- An approval covers the issue as the approver saw it. Change the issue afterwards and the action is refused, with the list of what changed.
- It installs with zero configuration and runs entirely on Atlassian.

## What we learned

Guardrails that live in the prompt are advice. A real control needs an enforcement point the agent can't talk its way past, here an executor that won't touch Jira without proof. And the most useful facts for judging risk were already in Jira.

## What's next for Safe Rovo Actions

- An admin settings page in Jira for choosing which changes need approval and who approves.
- More guarded actions: reassigning, priority changes, fix-version changes, bulk edits and deletes.
- Approver notifications.
- Policy packs for other teams: Jira Service Management resolutions and refunds, and edits to Confluence policy pages.
- An optional connector to an external ConsequenceOS, for organisations that want one policy and an independent verifier across Jira and agents outside Atlassian.
- A Marketplace listing.

## Built with

Atlassian Forge, Rovo, Forge UI Kit, Forge key-value storage, Jira Cloud REST API, Atlassian MCP (`rovo:mcp`), Node.js

## Links

- Code: the public GitHub repository for this project
- Design origin: https://github.com/Matutozi/Consequence-OS
- Installation link: from the Developer Console after enabling Sharing
- Video: the public YouTube URL. See [the video script](VIDEO_SCRIPT.md).
