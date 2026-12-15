# Deployment

The app runs entirely on Forge. There is no server to host, no database, and no variables or secrets to set. Each installation creates its own receipt signing key on first use.

## 1. Prepare Atlassian

1. Create an Atlassian account, and a Jira Cloud development site with Rovo available.
2. Install dependencies, log in, and register this source tree as a new app:

```bash
npm install
npx forge login
npx forge register "ConsequenceOS Safe Rovo Actions"
```

`forge register` replaces the zero app ID in `manifest.yml` with the real one. Don't run it again once environments and storage are in use.

## 2. Check, deploy, install

```bash
npm run check
npx forge lint
npx forge deploy
npx forge install
```

Choose Jira and enter the development site's hostname when prompted. Approve the requested scopes: reading and writing Jira work, and app storage.

## 3. Verify on your site

1. In Rovo Chat, enable **ConsequenceOS Guard**.
2. In the app's settings, turn on the **ConsequenceOS Safe Actions** MCP tools.
3. Invite a second user and make them an administrator of the test project.
4. Follow [the judge testing guide](JUDGE_TESTING.md) end to end, as both users.

To follow what the functions do while you test:

```bash
npx forge logs
npx forge tunnel   # run locally against your site while developing
```

## 4. Production and the judge installation link

```bash
npx forge deploy -e production
npx forge install -e production
```

Then open the app in the Atlassian Developer Console, set distribution to **Sharing**, select Jira, and copy the installation link into the Devpost submission. Install it once on a second site through that link, to check a fresh site works with nothing but the written judge guide.

## 5. Marketplace (later)

Because the app declares no external egress and stores everything in Forge storage, it's a candidate for the "Runs on Atlassian" programme. A listing also needs a privacy policy, support details, and Marketplace security requirements and review.
