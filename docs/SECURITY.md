# Security model

## Enforced properties

- **No receipt, no change.** The executor is the only code that changes Jira. It requires a receipt signed with this installation's key, for this tool and the hash of these exact arguments, that is unexpired (5 minutes) and unused. A receipt passes once.
- **Decisions come from Jira, not the agent.** The decision facts are read from Jira by the app, bound into the arguments and covered by the receipt. The agent can't supply or override them.
- **Approval covers the issue as it was.** Before changing Jira, the executor re-reads the issue and refuses if any approved fact changed: priority, blocking links, open incidents, release countdown, or the statuses involved.
- **A second person.** The requester can't approve their own request. The panel refuses it, and the approvals engine refuses it again, including for any request with no recorded requester.
- **The right second person.** Only administrators of the issue's project, or Jira administrators, get the approval buttons. If Jira can't confirm that permission, nobody gets them.
- **Approvers are named from Forge context,** never from anything the browser sends.
- **One decision, one use.** A request accepts one decision, and an approval can be used once within 10 minutes. Both are enforced with atomic create-if-absent writes.
- **Fails safe.** A change no rule covers waits for a person. An allow rule never matches on a value it can't read, while an ask or deny rule does.
- **Sites are isolated.** Each installation has its own Forge storage and its own receipt key. One site can't see, approve or run another's changes, or accept its receipts.
- **No data leaves Atlassian.** The app declares no external egress and needs no secrets to be configured.
- **Inputs are validated.** Jira issue keys, approval IDs and text lengths are checked before use.

## At-most-once tradeoff

An approval and a receipt are used up before Jira is called. If Jira then fails, or the drift check refuses, the change doesn't happen and the user must ask again, which needs a new approval for a held change. This prevents duplicate changes.

## What the audit log is and isn't

The audit log records every hold, decision, execution and refusal, with requester, approver, rule, approval ID and receipt ID, but never the text of a comment. It lives in the app's Forge storage. The app's own code could in principle overwrite it; it is append-only by design, not cryptographically tamper-evident. A customer who needs that can export it; an external anchor is on the roadmap.

## Known limitations

- **Coverage.** The app guards changes that go through it: the ConsequenceOS Guard agent and the app's MCP tools. Rovo's built-in agents, and integrations that call Jira directly, aren't intercepted. The app is meant to be the sanctioned path for agents, not a firewall around Jira.
- **The release countdown** is counted in whole UTC days. An approval given just before midnight can be refused by the drift check just after it.
- **One component.** The receipt is issued and verified inside the same app. That stops replays, argument swaps and unapproved execution within the app, but it's not an independent check by a separate system. Organisations that need one could connect an external ConsequenceOS; that connector is on the roadmap.
- **Approvers aren't notified yet.** They see requests in the issue panel and on the change-control page.

## Reporting vulnerabilities

Don't open a public issue for an exploitable vulnerability. Contact the repository owner privately with reproduction steps and impact.
