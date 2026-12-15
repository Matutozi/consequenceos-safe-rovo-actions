# ConsequenceOS Safe Rovo Actions

Risky actions by Rovo agents need a person's approval, and every decision is recorded.

A Forge app for Jira, built for Atlassian Codegeist 2026. It brings the
[ConsequenceOS](https://github.com/Matutozi/Consequence-OS) model to Rovo agents. Before a
Rovo agent's risky action runs, a gate decides allow, ask or deny. "Ask" holds the action
until a named person approves it, and every decision goes into a hash-chained audit log.

Work in progress. Today the app has one read action, `summarise-open-issues`.

## Develop

```bash
npm install
npm run check        # type check, Forge manifest schema, unit tests
npx forge login      # once, with an Atlassian API token
npx forge deploy
npx forge install    # on your development site
```

## License

Apache-2.0
