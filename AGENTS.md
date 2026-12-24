# Working on VizPilot

For any agent or person changing this repo. What it is and how to run it: [README.md](README.md). How it's built: [docs/design.md](docs/design.md).

## Deploying

- Merging or pushing to `main` deploys to **staging**. Pushing to the `prod` branch deploys to **prod**. Details: [docs/deploy.md](docs/deploy.md).
- **Never deploy to prod on your own.** Don't push to `prod` or run the Deploy workflow with `prod` until Joe tells you to, in your own session, for that change.
- After your work is on staging, check it there. Then give Joe the staging link and what changed, and ask Joe to tell you when to deploy it to prod.

## Before a pull request

- Run `npm run typecheck`, `npm test` and `npm run build`.
- After changing `agents/agents.ts` or vizkit's actions, run `npm run agents`. A test fails if `agents.json` is out of date.
- `vizkit/` imports nothing from outside itself, and the rest of the app imports it as `vizkit`. A test checks both.

## Rules

- Never commit secrets. The code holds only the names of secrets.
- Treelike is a rewrite of Sigfried Gold's TreeLike, which has no licence. Don't copy code from the original unless the original gets a licence that allows it.
