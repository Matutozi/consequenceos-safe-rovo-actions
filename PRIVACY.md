# Privacy policy: ConsequenceOS Safe Rovo Actions

Last updated: 15 December 2026

ConsequenceOS Safe Rovo Actions ("the app") is a Forge app for Jira Cloud. It adds a Rovo
agent whose actions pass through an approval gate, an Agent approvals page, and an audit log.
This policy explains what data the app handles and where it goes.

## Summary

- The app runs entirely on Atlassian Forge, inside Atlassian's cloud.
- It sends no data outside Atlassian. It has no servers, analytics or trackers of its own.
- The developer has no access to the data the app stores on your site.

## Data the app reads

When a person asks the agent to act, the app reads from Jira, as that person and with their
permissions:
- issues in the project they name (summary, status, priority, assignee, type, last update)
- the available status changes for the issues they name
- whether the person viewing the Agent approvals page is a Jira administrator

## Data the app stores

The app stores the following in Forge app storage. Atlassian hosts that storage separately for
each site where the app is installed.

- **Approval requests:** the Atlassian account ID of the person who asked, the action, its
  arguments (for example issue keys and a status name), the reason it was held, the decision,
  the account ID of who decided, and times.
- **Audit log entries:** a record of each decision and approval, with account IDs, the action,
  a one-line summary (including issue keys), a hash of the arguments, the outcome and times.

The app does not store issue contents, comments, email addresses or names. The approval page
shows names by looking up account IDs in Jira when the page is displayed.

## Data the app writes to Jira

- **Changes you ask for:** status changes and deletions of the issues you name, made as you
  and only when the gate allows them.
- **Comments:** when an action is held, a comment is added to the affected issues, as you,
  saying an action is waiting for approval and linking to the Agent approvals page.

## Who can see the data

**Jira administrators on your site** can see:
- pending approval requests, on the Agent approvals page
- the audit log

**Anyone who can see the affected issues** can see the comments.

**The developer** cannot see your site's data. The app's logs record only the type of decision,
the action and counts. They hold no account IDs, issue content or links.

## How long it is kept

- **Pending requests** leave the Agent approvals page after 24 hours.
- **Approval records and audit entries** stay in the app's storage while the app is installed,
  so the audit log stays complete.
- **After you uninstall the app,** Atlassian deletes the app's stored data according to its
  Forge data retention rules.

## Your choices

A Jira administrator can uninstall the app at any time from the site's app settings. Atlassian's
own privacy policy covers your Atlassian account and Jira data in general:
https://www.atlassian.com/legal/privacy-policy

## Contact

Questions about this policy or the app: open an issue at
https://github.com/Matutozi/consequenceos-safe-rovo-actions/issues
