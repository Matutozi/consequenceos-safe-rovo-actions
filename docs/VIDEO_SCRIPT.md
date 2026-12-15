# Demo video script

**Length:** under 5 minutes. **Audience:** Codegeist judges, who mostly check that what the video shows really works. **Story:** one release lead at a fintech, one real problem.

Record only what the deployed app does. Everything in this script is built and tested locally; check each scene on the real site before recording.

## Before recording

- The app is deployed to production and installed on a clean Jira site with Rovo.
- Two users: **Sam**, who asks the agent, and **Priya**, the release lead and project administrator.
- A project with the default workflow and a fix version **"2.4 release"** due in 3 days.
- Issues:
  - `PAY-101`: Medium bug, no links.
  - `PAY-142`: Highest bug "Card refunds fail for EU customers", in 2.4, blocking `PAY-150`.
  - `PAY-160`: Low task, for the drift scene.
- The MCP tools are enabled in the app settings, and a coding agent is connected (Claude Code or similar).
- Avoid copyrighted music, and show no real personal data.

## Scenes

### 1. The problem (0:00–0:30)

*On screen:* a Jira board for a payments team.

> "Engineering teams want AI agents moving Jira work. But at a regulated company, every change has to answer the auditor: who approved it, and was it someone other than the person who asked? An agent can close the P1 that blocks Friday's release, and nobody approved anything."

### 2. The promise (0:30–1:00)

*On screen:* title card, then the issue view with the ConsequenceOS approvals panel.

> "Safe Rovo Actions is change control for AI agents in Jira. Routine work flows. Risky changes need a second person. Every change is provable. Meet Priya, release lead at a fintech preparing for a SOC 2 audit."

### 3. Routine work flows (1:00–1:40)

*As Sam, in Rovo with ConsequenceOS Guard:*

1. "Add the comment 'Reproduced on staging' to PAY-101." → executed.
2. "Move PAY-101 to Done." → executed instantly.

> "Nothing risky about PAY-101, so nobody is interrupted. Most agent work looks like this."

### 4. Risky changes are held (1:40–2:40)

*As Sam:* "Move PAY-142 to Done."

*Show:* `approval_pending`, with the reasons: Moves to Done; Highest priority Bug; Blocks 1 open issue; Fix version due in 3 days. Open PAY-142: still In Progress.

> "The agent didn't decide this was risky, and it can't argue otherwise. The app read the priority, the blocked work and the release date from Jira itself."

*Then, in a coding agent connected through the Atlassian MCP server:* the same request. It's held the same way.

> "Same policy for any agent: Rovo, or a coding agent in a developer's editor."

### 5. A second person approves, in Jira (2:40–3:30)

*As Sam:* open PAY-142. The panel says someone else must approve, and there's no button.

*As Priya:* open PAY-142, or Apps → Agent change control. Show who asked, the exact action, the reasons, the rule and the deadline. Press **Approve**, then **Run approved action**. PAY-142 moves to Done.

> "Priya sees exactly what she's approving and why. Sam can't approve his own request, and the engine refuses it too."

### 6. Proof that holds (3:30–4:15)

1. Run the same approval again. It's refused: one approval, one change.
2. *As Sam:* "Move PAY-160 to Done" after giving PAY-160 a blocking link, so it's held. Priya approves. Before running it, someone raises PAY-160's priority to Highest. Press run. It's refused, with the list of what changed.

> "An approval covers the issue as Priya saw it. Jira changes only when the executor verifies a signed, single-use receipt for exactly that change, and the issue still matches."

### 7. The audit trail (4:15–4:45)

*On screen:* PAY-142's history in the panel (held → approved → executed), then Apps → Agent change control → **Audit log**, showing PAY-160's *refused* entry. Each entry shows who asked, who decided, the rule and the receipt.

> "This is what Priya hands her auditor. And it all runs on Atlassian: no external server, nothing leaves Jira, nothing to configure."

### 8. Close (4:45–5:00)

> "Built on Forge and Rovo, from the design of ConsequenceOS, our open-source execution-control engine. Next: admin-defined rules, service desks and Confluence. No receipt, no action."

## After recording

- Upload to YouTube as **Public**, and watch it in a logged-out browser.
- Check each scene against the judge guide. Judges will try the same steps.
- Put the URL in Devpost.
