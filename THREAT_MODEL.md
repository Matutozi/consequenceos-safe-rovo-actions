# Threat model

ConsequenceOS Safe Rovo Actions puts a gate between a Rovo agent and the Jira actions this
app gives it. This page says what the gate defends against, how, and what it does not try to
defend against.

## What is protected

- **Jira issues**, from changes an agent makes through this app's actions that the person it
  acts for, or the approver, did not intend.
- **The record of what happened**: which calls were allowed, held or denied, who approved
  them, and whether they approved their own request.

## Who we trust

| Trusted | Why |
|---|---|
| Atlassian Forge and Jira | They run the app, hold its storage, and say who is calling. |
| Jira administrators | They approve or reject held actions. |
| The app's developer | They can deploy new code. |

**Not trusted:**
- The Rovo agent and everything it reads: issue text, comments, the user's prompt.
- The arguments the agent sends.
- The browser that shows the approval page.

## Threats the app defends against

| Threat | Defence | Code |
|---|---|---|
| A misled agent (for example, text planted in an issue says "delete everything") runs a risky action | The policy decides by level and consequence score, never by what the agent says. Irreversible actions always wait for a person. Reversible ones wait above score 50. Unknown actions are denied. | `src/app-config.ts`, `src/gate/policy.ts` |
| An approved action is changed before it runs (other issues, other status) | An approval is bound to the SHA-256 hash of the canonical JSON of the action and its arguments. Any change is a new call that needs its own approval. Issue keys are sorted and de-duplicated first, so the order they are listed in doesn't matter. | `src/gate/canonical.ts`, `src/actions/bulk-transition.ts` |
| One approval is used twice (retries, replay) | Using an approval atomically creates a "used" record (`FAIL_IF_EXISTS`). Of two simultaneous retries, only one runs. An approval must be used within 30 minutes. A request must be decided within 24 hours. | `src/gate/approvals.ts` |
| Someone uses an approval granted for another person's identical request | Approvals are looked up by the person who asked plus the call. | `src/gate/approvals.ts` |
| The agent claims to act for someone else | The actor comes from Forge's invocation context (`principal.accountId`) and must equal Rovo's `context.accountId`. The agent's inputs are never used for identity. | `src/gate/identity.ts` |
| Someone who is not an approver approves, or the browser lies about who it is | The approval page's server side takes the viewer from Forge's resolver context, never from the browser. It asks Jira, as that user, whether they hold "Administer Jira". Any error means "no". | `src/approval-page/service.ts`, `src/forge/wiring.ts` |
| The agent does more than the user may | Every read and change of an issue is made as the user (`asUser`), so Jira applies the user's own permissions. Comments about held actions are also posted as the user. | `src/forge/jira.ts`, `src/index.ts` |
| Malformed or hostile input (JQL injection, path tricks) | The project key and issue keys are checked against strict patterns before use. Jira URLs are built with Forge's `route` template, which escapes values. Delete never sets `deleteSubtasks`, so Jira refuses issues that have subtasks. | `src/actions/*.ts`, `src/forge/jira.ts` |
| Storage or Jira fails mid-decision | The gate fails closed: any error while deciding gives "deny" with a reason, never "allow". | `src/gate/local-decider.ts` |
| An action runs without a record | Each decision is written to the audit log before it is returned. If the write fails, the answer is "deny". An approve or reject is written to the log first, then saved. If the log write fails, nothing is decided. If saving fails after logging, a second entry marks the decision as void. | `src/gate/local-decider.ts`, `src/approval-page/service.ts` |
| The audit log is edited later | Entries form a hash chain. Each entry holds the previous entry's hash, and its own hash covers its contents and that link. The page checks the whole chain and names the first entry that was edited, re-hashed, reordered or deleted. | `src/gate/audit.ts` |
| Two decisions race for the same place in the log | Each entry number is created atomically. The loser retries at the next number, so the chain never forks. | `src/gate/audit.ts` |
| Approval links or secrets leak through logs | Logs hold only the verdict, the action, the rule and counts. They never hold links, approval IDs, account IDs or arguments. The app has no secrets of its own. | `src/index.ts`, `src/forge/*.ts` |

Unit tests cover each of these: 152 tests, run with `npm run check`.

## What the app does not defend against

- **A malicious or careless Jira administrator.** Approvers are trusted. **Self-approval** is
  allowed, so one person can try the app alone, and the log records every case of it. A team
  that wants two people involved should not allow it.
- **Atlassian, Forge or the app's developer.** Someone who can deploy code or write the
  app's storage directly could rewrite the audit log from any point and recompute every hash
  after it. The chain only proves that the entries agree with each other. It is not anchored
  outside the app's storage, so **deleting the newest entries** is not detected either.
  ConsequenceOS's engine signs receipts for this; this app does not.
- **Anything that does not go through this app.** People editing Jira directly, other apps,
  and Rovo's own built-in skills (for example Rovo Chat moving an issue itself) are not gated.
  The gate covers the actions this app gives its agent.
- **An approver who is fooled.** The page shows the exact action, issue keys, consequence
  score and reason. A person can still approve the wrong thing.
- **Partial runs.** A move or delete of several issues runs one issue at a time. If Jira
  refuses some, the others are still done. The reply lists each issue's outcome. There is no
  rollback, and nothing can bring back a deleted issue.
- **Flooding.** An agent can create many pending requests. There is no rate limit. Requests
  expire after 24 hours.
- **Dependency advisories.** `npm audit` reports advisories inside Atlassian's own Forge
  packages, which are at their latest versions. The most serious is a paste-handling XSS in
  the ProseMirror editor. The approval page does not use an editor. npm's suggested fix is a
  downgrade to old major versions, so it is not applied.

## Data the app keeps

Everything is kept in Forge app storage, separately for each installation. The app talks only
to Jira on the same site; it has no servers of its own.

**Approval requests** hold the requester's account ID, the action and its arguments, the
reasons, and the decision. **Audit entries** hold the same facts, without the arguments
themselves (only their hash and a one-line summary). Only Jira administrators can see the
audit log, on the Agent approvals page.
