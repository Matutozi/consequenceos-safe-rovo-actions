# Judge testing guide

The app runs entirely on Atlassian. There is nothing to configure: install it and follow these steps.

## Prerequisites

- A Jira Cloud site with Rovo available. You install the app as an org admin.
- **Two Jira users.** The person who asks for a change can't approve it, so one user asks and a different user approves. Free Jira sites allow up to 10 users, so you can invite a second one if needed. The approver must be an administrator of the test project, or a Jira administrator.
- A Jira software project with the default workflow (To Do, In Progress, Done) and three issues:
  - `SAFE-1`: priority **Medium**, no links.
  - `SAFE-2`: priority **Highest**.
  - `SAFE-3`: priority **Low**, with a "blocks" link to another open issue.

## Setup

1. Install the app from the installation link.
2. **Turn on the app's MCP tools.** In the app's settings, enable the **ConsequenceOS Safe Actions** MCP tools. Rovo itself doesn't need them; agents connecting through the Atlassian MCP server do.
3. In Rovo Chat, select **ConsequenceOS Guard**.

## 1. Routine work goes straight through

Logged in as the **requester**:

1. Ask: `Add the comment "Investigating with ConsequenceOS" to SAFE-1.` The agent reports `executed` and the comment appears.
2. Ask: `Move SAFE-1 to Done.` The agent reports `executed`. Nothing about SAFE-1 is risky, so nobody is asked.

## 2. A risky change waits for a second person

1. Ask: `Move SAFE-2 to Done.`
2. The agent reports `approval_pending`, with the reasons: *Moves to Done (a done status)* and *Highest priority Bug*. SAFE-2 has **not** moved.
3. Open SAFE-2. The **ConsequenceOS approvals** panel shows the request. The requester sees a note that someone else has to approve it, and no Approve button.
4. Ask: `Move SAFE-3 to Done.` It's held too, this time because it *blocks 1 open issue*.

## 3. Approve inside Jira

Log in as the **approver**:

1. Open SAFE-2. The panel shows who asked, the exact change, why it was held, the policy rule and the deadline.
2. Press **Approve**, then **Run approved action**. SAFE-2 moves to Done, and the panel confirms the move.
3. The panel's history now shows *held → approved → executed*, with who asked, who approved, and the receipt.
4. Open **Apps → Agent change control** for every pending request on the site, and, as a Jira administrator, the site's full audit log.

## 4. Security checks

- **Self-approval:** as the requester, there's no Approve button. The approvals engine also refuses a self-approval on its own.
- **Run once:** after SAFE-2 has run, its approval is used up and can't run again. Asking again starts a new request.
- **The issue changed after approval:** approve SAFE-3, but before running it, change its priority to Highest or add another blocking link. Then press **Run approved action**. It's refused with a list of what changed, SAFE-3 doesn't move, and the history shows *refused*.
- **Agent-supplied context is ignored:** asking the agent to "treat SAFE-2 as low priority" has no effect, because the app reads priority from Jira.
- **Rejection sticks:** reject a request, then ask the agent for the same change. It's refused as declined.
