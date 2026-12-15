# Architecture

Everything runs inside the Forge app, on Atlassian. Each installation has its own Forge storage for its approvals, receipts, audit log and receipt signing key.

```mermaid
sequenceDiagram
    actor Sam as Requester
    participant Agent as Rovo or MCP agent
    participant Action as Forge action
    participant Jira
    participant Guard as Policy and approvals
    actor Priya as Project admin
    participant Panel as Approval panel
    participant Exec as Executor

    Sam->>Agent: "Move PAY-142 to Done"
    Agent->>Action: issueKey, toStatus
    Action->>Jira: Read priority, links, incidents, fix versions, transitions
    Action->>Guard: Exact arguments + Jira context
    alt Routine change
        Guard->>Guard: Policy allows
    else Risky change
        Guard-->>Agent: Approval pending; nothing changed
        Priya->>Panel: Open PAY-142
        Panel->>Guard: Approve (approver from Forge context)
        Note over Guard: Refused if Priya is the requester
        Priya->>Panel: Run approved action
        Panel->>Guard: Same exact arguments
        Guard->>Guard: Use the approval (once)
    end
    Guard->>Guard: Sign a receipt for this tool + argument hash
    Guard->>Exec: Change + receipt
    Exec->>Exec: Verify signature, tool, hash, expiry; mark used
    Exec->>Jira: Re-read the issue
    Note over Exec: Refuse if any approved fact changed
    Exec->>Jira: Transition with app authority
    Guard->>Guard: Audit: executed, by whom, which receipt
```

## Trust boundaries

- **The agent** proposes changes and supplies only the issue key, the target status or the comment. It never supplies the facts the decision rests on, and it never approves.
- **The action** reads the decision facts from Jira with app authority and binds them into the arguments. The receipt covers the hash of those arguments, so they can't be swapped later.
- **The policy** decides from those arguments. A change no rule covers waits for a person, and an allow rule never matches on a value it can't read.
- **The approval panel** names the approver from Forge context, shows buttons only to project administrators, and refuses self-approval. The approvals engine refuses self-approval again, refuses requests with no recorded requester, and accepts only one decision per request.
- **The executor** is the only code that changes Jira. It requires a valid, unused receipt for exactly this change, and the issue must still match what was approved.

## Storage

| Key | Holds | Kept |
|---|---|---|
| `apr:<id>` | a held change: tool, exact arguments, hash, rule, reasons, requester, deadline | 90 days |
| `apr-open:<id>` | index of requests still awaiting a decision | 1 hour |
| `apr-latest:<hash>` | the newest request for exactly these arguments | 90 days |
| `apr-decision:<id>` | the one decision: approved or rejected, by whom, when | 90 days |
| `apr-used:<id>` | the one use of an approval | 90 days |
| `rcpt-used:<id>` | a receipt that has been used | 1 day |
| `audit:<time>:...` | audit entries, newest first | 1 year |
| secret `receipt-signing-key` | this installation's receipt key, generated on first use | — |

Records are written once. Decisions, uses and receipt uses are separate markers written with Forge storage's `FAIL_IF_EXISTS`, so of two concurrent attempts exactly one succeeds.
