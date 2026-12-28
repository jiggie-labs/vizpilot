# Working on VizPilot

For any agent or person changing this repo. What it is and how to run it: [README.md](README.md). How it's built: [docs/design.md](docs/design.md).

## Deploying

- Merging or pushing to `main` deploys to **staging**, unless only docs changed. Pushing to the `prod` branch deploys to **prod**. Details: [docs/deploy.md](docs/deploy.md).
- After your work is on staging, check it there. Then give the person you're working with the staging link and what changed, and ask them to tell you when to deploy it to prod.

## Before a pull request

- Pull requests run no checks on GitHub, to save Actions minutes (Joe, 2026-12-26). Run the tests that matter for your change on your own computer, then merge. GitHub runs them on `main`: look at that run, and fix `main` first if it fails.
- Run `npm run typecheck`, `npm test` and `npm run build`.
- After changing `agents/agents.ts` or vizkit's actions, run `npm run agents`. A test fails if `agents.json` is out of date.
- `vizkit/` imports nothing from outside itself, and the rest of the app imports it as `vizkit`. A test checks both.

## Rules

- Never commit secrets. The code holds only the names of secrets.
- Treelike is a rewrite of Sigfried Gold's [TreeLike](https://github.com/Sigfried/treelike). Don't copy code from the original: it has no licence, and a former employer of Sigfried's may own it. Keep the credit to Sigfried that shows on the chart.

## Tickets

- When you start work on a GitHub issue, set its Status on the [project board](https://jf4.dev/vizpilot-board) to "In Progress".
- When it is merged or closed, set its Status to "Done".
- Push your work, and merge your own pull requests once your local tests pass, unless Joe asked otherwise. Changes to sign-in, account deletion, secrets or personal data get a separate review by another agent before merging.
